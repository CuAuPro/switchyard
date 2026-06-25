import prismaPkg from '@prisma/client';
import type { EnvironmentStatus as EnvironmentStatusType, Prisma } from '@prisma/client';
import fetch from 'node-fetch';

import { env as config } from '../config/env.js';
import { getDockerContainerState, inspectDockerContainerHealth } from '../lib/docker.js';
import { parseEnvironmentMetadata } from '../lib/environmentMetadata.js';
import { prisma } from '../lib/prisma.js';
import { recordHealth, switchEnvironment } from '../services/serviceRegistry.js';

const SYSTEM_ACTOR = { id: 'system', role: 'admin' as const };
const { EnvironmentStatus } = prismaPkg;
type HealthCheckMode = 'endpoint' | 'container' | 'disabled';

const normalizeHealthPath = (healthEndpoint?: string | null) => {
  if (!healthEndpoint) return null;
  if (/^https?:\/\//i.test(healthEndpoint)) {
    return healthEndpoint;
  }
  return healthEndpoint.startsWith('/') ? healthEndpoint : `/${healthEndpoint}`;
};

const resolveHealthTargets = (
  environment: { targetUrl: string; metadata: Prisma.JsonValue | null },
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
  environment: { id: string; targetUrl: string; metadata: Prisma.JsonValue | null },
  serviceHealthEndpoint?: string | null,
) => {
  const urls = resolveHealthTargets(environment, serviceHealthEndpoint);
  if (urls.length === 0) {
    await recordHealth(environment.id, EnvironmentStatus.unknown, undefined);
    return false;
  }

  let lastLatency: number | undefined;
  let lastStatus: EnvironmentStatusType | null = null;

  for (const url of urls) {
    const start = Date.now();
    try {
      const response = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(5000) });
      lastLatency = Date.now() - start;
      if (response.ok) {
        await recordHealth(environment.id, EnvironmentStatus.healthy, lastLatency);
        return true;
      }
      lastStatus = EnvironmentStatus.degraded;
    } catch {
      lastStatus = EnvironmentStatus.unhealthy;
    }
  }

  await recordHealth(environment.id, lastStatus ?? EnvironmentStatus.unhealthy, lastLatency);
  return false;
};

const normalizeHealthCheckMode = (
  mode?: string | null,
  healthEndpoint?: string | null,
): HealthCheckMode => {
  if (mode === 'endpoint' || mode === 'container' || mode === 'disabled') {
    return mode;
  }
  return healthEndpoint ? 'endpoint' : 'container';
};

const checkEnvironmentContainerHealth = async (
  environment: { id: string; metadata: Prisma.JsonValue | null },
) => {
  const metadata = parseEnvironmentMetadata(environment.metadata);
  if (!metadata.containerName) {
    await recordHealth(environment.id, EnvironmentStatus.unknown, undefined);
    return false;
  }

  const state = await getDockerContainerState(metadata.containerName);
  if (state !== 'running') {
    await recordHealth(environment.id, EnvironmentStatus.unknown, undefined);
    return false;
  }

  const health = await inspectDockerContainerHealth(metadata.containerName);
  if (health === 'healthy' || health === 'no-healthcheck') {
    await recordHealth(environment.id, EnvironmentStatus.healthy, undefined);
    return true;
  }
  if (health === 'starting') {
    await recordHealth(environment.id, EnvironmentStatus.degraded, undefined);
    return false;
  }
  await recordHealth(environment.id, EnvironmentStatus.unhealthy, undefined);
  return false;
};

const run = async () => {
  const services = await prisma.service.findMany({
    include: { environments: true },
  });
  for (const service of services) {
    for (const environment of service.environments) {
      const metadata = (environment.metadata as Prisma.JsonObject | null) ?? null;
      const containerState =
        metadata?.containerState === 'running' ? 'running' : 'stopped';
      if (containerState !== 'running') {
        await recordHealth(environment.id, EnvironmentStatus.unknown, undefined);
        continue;
      }
      const healthCheckMode = normalizeHealthCheckMode(
        (service as unknown as Record<string, unknown>).healthCheckMode as string | null | undefined,
        service.healthEndpoint,
      );
      if (healthCheckMode === 'disabled') {
        await recordHealth(environment.id, EnvironmentStatus.unknown, undefined);
        continue;
      }
      const healthy =
        healthCheckMode === 'container'
          ? await checkEnvironmentContainerHealth(environment)
          : await checkEnvironment(environment, service.healthEndpoint);
      if (!healthy && environment.isActive) {
        const fallback = service.environments.find((env) => env.id !== environment.id && env.status === EnvironmentStatus.healthy);
        if (fallback) {
          await switchEnvironment(
            { serviceId: service.id, toLabel: fallback.label, reason: 'Automated health failover', initiatedBy: SYSTEM_ACTOR.id },
            SYSTEM_ACTOR,
          );
        }
      }
    }
  }
};

export const bootstrapHealthMonitor = () => {
  const tick = () => {
    void run().catch((error) => console.error('Health monitor error', error));
  };
  tick();
  setInterval(tick, config.healthCheckIntervalMs);
};
