import { env as config } from '../config/env.js';
import { getDockerContainerState, inspectDockerContainerHealth } from '../lib/docker.js';
import { parseEnvironmentMetadata } from '../lib/environmentMetadata.js';
import type { EnvironmentStatus, JsonValue } from '../db/models.js';
import { listServicesWithEnvironments } from '../db/services.js';
import { hasPendingOperation } from '../db/operations.js';
import { recordHealth, switchEnvironment } from '../services/serviceRegistry.js';

const SYSTEM_ACTOR = { id: 'system', role: 'admin' as const };

const normalizeHealthPath = (healthEndpoint?: string | null) => {
  if (!healthEndpoint) return null;
  if (/^https?:\/\//i.test(healthEndpoint)) {
    return healthEndpoint;
  }
  return healthEndpoint.startsWith('/') ? healthEndpoint : `/${healthEndpoint}`;
};

const resolveHealthTargets = (
  environment: { targetUrl: string; metadata: JsonValue | null },
  serviceHealthEndpoint?: string | null,
) => {
  const normalized = normalizeHealthPath(serviceHealthEndpoint);
  if (!normalized) {
    return [];
  }

  if (/^https?:\/\//i.test(normalized)) {
    return [normalized];
  }

  const metadata = parseEnvironmentMetadata(environment.metadata);
  const targets: string[] = [];
  const hostBase = config.routerTargetHost.replace(/\/$/, '');
  const normalizedTargetUrl = environment.targetUrl?.replace(/\/$/, '');

  if (config.healthUseContainerTargets && metadata.containerName && metadata.appPort) {
    targets.push(`http://${metadata.containerName}:${metadata.appPort}${normalized}`);
  }

  if (metadata.hostPort) {
    targets.push(`${hostBase}:${metadata.hostPort}${normalized}`);
  }

  if (normalizedTargetUrl) {
    targets.push(`${normalizedTargetUrl}${normalized}`);
  }

  return Array.from(new Set(targets));
};

const checkEnvironment = async (
  environment: { id: string; targetUrl: string; metadata: JsonValue | null; releaseId: string | null },
  serviceHealthEndpoint?: string | null,
) => {
  const urls = resolveHealthTargets(environment, serviceHealthEndpoint);
  if (urls.length === 0) {
    await recordHealth(environment.id, 'unknown', undefined, environment.releaseId);
    return false;
  }

  let lastLatency: number | undefined;
  let lastStatus: EnvironmentStatus | null = null;

  for (const url of urls) {
    const start = Date.now();
    try {
      const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(5000), redirect: 'manual' });
      await response.body?.cancel();
      lastLatency = Date.now() - start;
      if (response.ok) {
        await recordHealth(environment.id, 'healthy', lastLatency, environment.releaseId);
        return true;
      }
      lastStatus = 'degraded';
    } catch {
      lastStatus = 'unhealthy';
    }
  }

  await recordHealth(environment.id, lastStatus ?? 'unhealthy', lastLatency, environment.releaseId);
  return false;
};

const checkEnvironmentContainerHealth = async (
  environment: { id: string; metadata: JsonValue | null; releaseId: string | null },
) => {
  const metadata = parseEnvironmentMetadata(environment.metadata);
  if (!metadata.containerName) {
    await recordHealth(environment.id, 'unknown', undefined, environment.releaseId);
    return false;
  }

  const state = await getDockerContainerState(metadata.containerName);
  if (state !== 'running') {
    await recordHealth(environment.id, 'unknown', undefined, environment.releaseId);
    return false;
  }

  const health = await inspectDockerContainerHealth(metadata.containerName);
  if (health === 'no-healthcheck') {
    await recordHealth(environment.id, 'unknown', undefined, environment.releaseId);
    return null;
  }
  if (health === 'healthy') {
    await recordHealth(environment.id, 'healthy', undefined, environment.releaseId);
    return true;
  }
  if (health === 'starting') {
    await recordHealth(environment.id, 'degraded', undefined, environment.releaseId);
    return false;
  }
  await recordHealth(environment.id, 'unhealthy', undefined, environment.releaseId);
  return false;
};

const failures = new Map<string, number>();
const cooldown = new Map<string, number>();

const run = async () => {
  const services = listServicesWithEnvironments();
  for (const service of services) {
    if (hasPendingOperation(service.id)) continue;
    const healthy = new Set<string>();
    for (const environment of service.environments) {
      if (hasPendingOperation(service.id)) break;
      const { containerState } = parseEnvironmentMetadata(environment.metadata);
      if (containerState !== 'running' || service.healthCheckMode === 'disabled') {
        if (environment.isActive && service.healthCheckMode !== 'disabled') {
          failures.set(environment.id, (failures.get(environment.id) ?? 0) + 1);
        } else {
          failures.delete(environment.id);
        }
        await recordHealth(environment.id, 'unknown', undefined, environment.releaseId);
        continue;
      }
      const ready = service.healthCheckMode === 'container'
        ? await checkEnvironmentContainerHealth(environment)
        : await checkEnvironment(environment, service.healthEndpoint);
      if (ready) {
        healthy.add(environment.id);
        failures.delete(environment.id);
      } else if (ready === false) {
        failures.set(environment.id, (failures.get(environment.id) ?? 0) + 1);
      } else {
        failures.delete(environment.id);
      }
    }
    const active = service.environments.find((environment) => environment.isActive);
    const fallback = service.environments.find((environment) => !environment.isActive && healthy.has(environment.id));
    if (service.autoFailover && active && fallback && (failures.get(active.id) ?? 0) >= 3 &&
        !hasPendingOperation(service.id) && (cooldown.get(service.id) ?? 0) <= Date.now()) {
      cooldown.set(service.id, Date.now() + Math.max(60000, config.healthCheckIntervalMs * 2));
      await switchEnvironment(
        { serviceId: service.id, toLabel: fallback.label, reason: 'Automated health failover' }, SYSTEM_ACTOR,
      );
    }
  }
  const slots = new Set(services.flatMap((service) => service.environments.map((environment) => environment.id)));
  for (const id of failures.keys()) if (!slots.has(id)) failures.delete(id);
  const apps = new Set(services.map((service) => service.id));
  for (const id of cooldown.keys()) if (!apps.has(id)) cooldown.delete(id);
};

export const bootstrapHealthMonitor = () => {
  const tick = async () => {
    try {
      await run();
    } catch (error) {
      console.error('Health monitor error', error);
    } finally {
      setTimeout(tick, config.healthCheckIntervalMs).unref();
    }
  };
  void tick();
};
