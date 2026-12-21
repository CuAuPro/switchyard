import { setTimeout as delay } from 'node:timers/promises';
import YAML from 'yaml';
import { normalizeHostname, hostnameFamily, endpointHostname } from '../lib/hostnames.js';
import { validateComposeEnvFile } from '../lib/composeEnv.js';

import { getDatabase } from '../db/database.js';
import { beginOperation, hasPendingOperation, listOperations } from '../db/operations.js';
import { addActivity, addDeployment, finishDeployment } from '../db/history.js';
import type { JsonObject, JsonValue, ServiceEnvironment, ServiceWithRelations, User } from '../db/models.js';
import {
  createService,
  deleteServiceRecord,
  findService,
  findServiceWithHistory,
  listEnvironmentMetadata,
  listServicesWithHistory,
  serviceNameExists,
  setActiveEnvironment,
  updateEnvironment,
  updateEnvironmentHealth,
  updateServiceConfiguration,
  writeObservedContainerState,
  type EnvironmentChanges,
  type ServiceChanges,
} from '../db/services.js';
import { env as envConfig, type Role } from '../config/env.js';
import { applyHostnameChange, assertHostnameAvailable, serializeRouteMutation, applyTrafficChange, publicRoutes, publicUrl, regenerateCaddyfile, routingStatus } from '../lib/caddyfile.js';
import {
  type DockerRegistryAuth,
  ensureDockerContainer,
  ensureDockerComposeProject,
  getDockerContainerState,
  inspectDockerContainerHealth,
  resolveReleaseImage,
  removeDockerComposeProject,
  removeDockerContainer,
  stopDockerComposeProject,
  stopDockerContainer,
} from '../lib/docker.js';
import { parseEnvironmentMetadata, ContainerState, RuntimeKind } from '../lib/environmentMetadata.js';
import { hasComposeHealthcheck } from '../lib/composeHealth.js';
import { findAvailablePort, isPortAvailable } from '../lib/ports.js';
import { HttpError } from '../middleware/errorHandler.js';
import { eventBus } from '../utils/eventBus.js';

type ServiceInput = {
  name: string;
  hostname: string;
  description?: string;
  repositoryUrl?: string;
  healthCheckMode?: 'endpoint' | 'container' | 'disabled';
  healthEndpoint?: string;
  registryHost?: string;
  registryUsername?: string;
  registryPassword?: string;
  environments: Array<{
    label: string;
    runtimeKind?: RuntimeKind;
    dockerImage?: string;
    composeYaml?: string;
    composeProjectName?: string;
    appPort?: number;
    publishHostPorts?: boolean;
    envVars?: Record<string, string>;
  }>;
};

type DeploymentInput = {
  bothSlots?: boolean;
  serviceId: string;
  environmentLabel: string;
  version?: string;
  dockerImage?: string;
  composeYaml?: string;
  appPort?: number;
};

type SwitchInput = {
  serviceId: string;
  toLabel: string;
  allowUnverified?: boolean;
  reason?: string;
  initiatedBy?: string;
};

type EnvironmentUpdateInput = {
  label: string;
  runtimeKind?: RuntimeKind;
  dockerImage?: string;
  composeYaml?: string;
  composeProjectName?: string;
  appPort?: number;
  publishHostPorts?: boolean;
  envVars?: Record<string, string>;
  removeEnvVars?: string[];
};

type UpdateServiceInput = {
  serviceId: string;
  hostname?: string;
  autoFailover?: boolean;
  description?: string;
  repositoryUrl?: string;
  healthCheckMode?: 'endpoint' | 'container' | 'disabled';
  healthEndpoint?: string;
  registryHost?: string;
  registryUsername?: string;
  registryPassword?: string;
  environments?: EnvironmentUpdateInput[];
};

type EnvironmentToggleInput = {
  serviceId: string;
  environmentLabel: string;
  confirmProductionStop?: boolean;
};


type ActivityActor = { id?: string; role?: Role };

type ActorUser = Pick<User, 'id' | 'role'> & Partial<Pick<User, 'email' | 'name'>>;

type LogActivityInput = {
  serviceId: string;
  environmentId?: string;
  actor?: ActivityActor;
  type: string;
  message: string;
  metadata?: Record<string, unknown>;
};

const logActivity = async ({ serviceId, environmentId, actor, type, message, metadata }: LogActivityInput) => {
  try {
    addActivity({
      serviceId,
      environmentId: environmentId ?? null,
      actorId: actor?.id ?? null,
      actorRole: actor?.role ?? null,
      type,
      message,
      metadata,
    });
  } catch (error) {
    console.error('[ACTIVITY] Failed to record event', { serviceId, type, error });
  }
};

const requireRole = (role: Role, allowed: Role[]) => {
  if (!allowed.includes(role)) {
    throw new HttpError(403, 'Insufficient permissions');
  }
};

const safeRegenerateCaddy = async (context: string) => {
  try {
    await regenerateCaddyfile();
  } catch (error) {
    console.error(`[CADDY] Failed to regenerate after ${context}`, error);
  }
};

const sanitizeName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/Ä‘/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
const SLOT_A_LABEL = 'slot-a';
const SLOT_B_LABEL = 'slot-b';

const buildContainerName = (serviceName: string, label: string) =>
  `switchyard-${sanitizeName(serviceName)}-${sanitizeName(label)}`;
const buildComposeProjectName = (serviceName: string, label: string) =>
  `switchyard-${sanitizeName(serviceName)}-${sanitizeName(label)}`;
const buildComposeRouteAlias = (projectName: string, serviceName: string) =>
  sanitizeName(`${projectName}-${serviceName}`);

type ComposePublishedRoute = {
  serviceName: string;
  port: number;
  alias: string;
};

const parseMetadata = parseEnvironmentMetadata;
const normalizeRuntimeKind = (value?: string | null): RuntimeKind =>
  value === 'docker-compose' ? 'docker-compose' : 'docker';

const normalizeEnvVars = (envVars?: Record<string, string>): Record<string, string> | undefined => {
  if (!envVars) return undefined;
  const normalized = Object.fromEntries(
    Object.entries(envVars)
      .map(([key, value]) => [key.trim(), value])
      .filter(([key, value]) => key.length > 0 && typeof value === 'string'),
  );
  return Object.keys(normalized).length > 0 ? normalized : undefined;
};

const normalizeTextField = (value?: string): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const normalizeComposeYaml = (value?: string) => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? `${trimmed}\n` : undefined;
};

const normalizeHealthCheckMode = (
  mode?: string,
  healthEndpoint?: string,
): 'endpoint' | 'container' | 'disabled' => {
  if (mode === 'endpoint' || mode === 'container' || mode === 'disabled') {
    return mode;
  }
  return normalizeTextField(healthEndpoint) ? 'endpoint' : 'container';
};

const buildRegistryAuth = (service: {
  registryHost?: string | null;
  registryUsername?: string | null;
  registryPassword?: string | null;
}): DockerRegistryAuth | undefined => {
  const username = normalizeTextField(service.registryUsername ?? undefined);
  const password = normalizeTextField(service.registryPassword ?? undefined);
  if (!username || !password) return undefined;
  const registry = normalizeTextField(service.registryHost ?? undefined);
  return {
    registry,
    username,
    password,
  };
};

const resolveRuntimeDockerImage = (image: string, registryHost?: string | null) => {
  const trimmedImage = image.trim();
  const normalizedRegistryHost = normalizeTextField(registryHost ?? undefined);
  if (!trimmedImage || !normalizedRegistryHost) return trimmedImage;
  if (trimmedImage.startsWith(`${normalizedRegistryHost}/`)) return trimmedImage;
  return `${normalizedRegistryHost}/${trimmedImage}`;
};

const sameEnvVars = (left?: Record<string, string>, right?: Record<string, string>) => {
  const a = normalizeEnvVars(left);
  const b = normalizeEnvVars(right);
  if (!a && !b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key, index) => key === keysB[index] && a[key] === b[key]);
};

const cloneMetadata = (metadata: JsonValue | null | undefined): JsonObject => {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    return { ...(metadata as JsonObject) };
  }
  return {};
};

const parseComposeYamlConfig = ({
  composeYaml,
  composeProjectName,
}: {
  composeYaml?: string;
  composeProjectName: string;
}) => {
  const normalizedComposeYaml = normalizeComposeYaml(composeYaml);
  if (!normalizedComposeYaml) {
    return {
      composeYaml: normalizedComposeYaml,
      composeFile: normalizedComposeYaml ? `.switchyard/compose-projects/${composeProjectName}.compose.yml` : undefined,
      composeProjectName,
    };
  }

  let parsed: unknown;
  try {
    parsed = YAML.parse(normalizedComposeYaml);
  } catch (error) {
    throw new HttpError(
      400,
      `docker-compose.yaml is invalid: ${error instanceof Error ? error.message : 'parse failed'}`,
    );
  }

  const services =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>).services
      : undefined;
  if (!services || typeof services !== 'object' || Array.isArray(services)) {
    throw new HttpError(400, 'docker-compose.yaml must define a top-level services map');
  }

  return {
    composeYaml: normalizedComposeYaml,
    composeFile: `.switchyard/compose-projects/${composeProjectName}.compose.yml`,
    composeProjectName,
  };
};

const extractComposeServicePorts = (serviceConfig: Record<string, unknown>) => {
  const detectedPorts = new Set<number>();
  const ports = Array.isArray(serviceConfig.ports) ? serviceConfig.ports : [];
  for (const entry of ports) {
    if (typeof entry === 'number' && Number.isInteger(entry) && entry > 0) {
      detectedPorts.add(entry);
      continue;
    }
    if (typeof entry === 'string') {
      const parts = entry.split(':');
      const candidate = parts[parts.length - 1]?.split('/')[0]?.trim();
      if (candidate && /^\d+$/.test(candidate)) {
        detectedPorts.add(Number(candidate));
      }
      continue;
    }
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const target = (entry as Record<string, unknown>).target;
      if (typeof target === 'number' && Number.isInteger(target) && target > 0) {
        detectedPorts.add(target);
      }
    }
  }

  const expose = Array.isArray(serviceConfig.expose) ? serviceConfig.expose : [];
  for (const entry of expose) {
    if (typeof entry === 'number' && Number.isInteger(entry) && entry > 0) {
      detectedPorts.add(entry);
    }
    if (typeof entry === 'string' && /^\d+$/.test(entry.trim())) {
      detectedPorts.add(Number(entry.trim()));
    }
  }

  return [...detectedPorts].sort((a, b) => a - b);
};

const extractComposePublishedRoutes = (composeYaml: string, composeProjectName: string) => {
  const parsed = YAML.parse(composeYaml);
  const services =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>).services
      : undefined;
  if (!services || typeof services !== 'object' || Array.isArray(services)) {
    return { routes: [] as ComposePublishedRoute[], ambiguousServices: [] as string[] };
  }

  const routes: ComposePublishedRoute[] = [];
  const ambiguousServices: string[] = [];
  for (const [serviceName, rawConfig] of Object.entries(services as Record<string, unknown>)) {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      continue;
    }
    const candidatePorts = extractComposeServicePorts(rawConfig as Record<string, unknown>);
    if (candidatePorts.length === 1) {
      routes.push({
        serviceName,
        port: candidatePorts[0],
        alias: buildComposeRouteAlias(composeProjectName, serviceName),
      });
    } else if (candidatePorts.length > 1) {
      ambiguousServices.push(`${serviceName} (${candidatePorts.join(', ')})`);
    }
  }

  return { routes, ambiguousServices };
};

const mergeMetadata = (
  metadata: JsonValue | null | undefined,
  patch: Record<string, JsonValue | undefined>,
): JsonObject => {
  const base = cloneMetadata(metadata);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete base[key];
    else base[key] = value;
  }
  return base;
};

const reserveHostPort = async (preferred: number | undefined, usedPorts: Set<number>) => {
  if (preferred && !usedPorts.has(preferred) && (await isPortAvailable(preferred))) {
    usedPorts.add(preferred);
    return preferred;
  }
  const port = await findAvailablePort(usedPorts);
  usedPorts.add(port);
  return port;
};

const gatherUsedPorts = (excludeEnvironmentId?: string) => {
  const environments = listEnvironmentMetadata();
  const used = new Set<number>();
  for (const env of environments) {
    if (excludeEnvironmentId && env.id === excludeEnvironmentId) continue;
    const { hostPort } = parseMetadata(env.metadata);
    if (hostPort) {
      used.add(hostPort);
    }
  }
  return used;
};

const routerHost = envConfig.routerTargetHost.replace(/\/$/, '');

const buildTargetUrl = (hostPort: number | undefined, metadata: JsonValue | null) => {
  const meta = parseMetadata(metadata);
  const composeRoute = meta.composeRoutes?.[0];
  if (envConfig.dockerNetwork && composeRoute) {
    return `http://${composeRoute.alias}:${composeRoute.port}`;
  }
  if (envConfig.dockerNetwork && meta.containerName && meta.appPort) {
    return `http://${meta.containerName}:${meta.appPort}`;
  }
  if (hostPort) return `${routerHost}:${hostPort}`;
  throw new HttpError(400, 'Configure DOCKER_NETWORK or enable host port publishing for image slots.');
};

const resolveDockerImage = (envInput: ServiceInput['environments'][number], existing?: string | null) =>
  envInput.dockerImage ?? existing ?? null;

const buildEnvRecord = async ({
  serviceName,
  label,
  input,
  existing,
  usedPorts,
  isActive,
}: {
  serviceName: string;
  label: string;
  input: ServiceInput['environments'][number];
  existing?: ServiceEnvironment;
  usedPorts: Set<number>;
  isActive: boolean;
}) => {
  const existingMeta = parseMetadata(existing?.metadata);
  const { hostPort: existingHostPort, appPort: existingAppPort, envVars: existingEnvVars } = existingMeta;
  const envVars = normalizeEnvVars(input.envVars) ?? existingEnvVars;
  const runtimeKind = normalizeRuntimeKind(input.runtimeKind ?? existingMeta.runtimeKind);
  const publishHostPorts = runtimeKind === 'docker' && (input.publishHostPorts ?? existingMeta.publishHostPorts ?? false);
  const hostPort = publishHostPorts ? await reserveHostPort(existingHostPort, usedPorts) : undefined;
  const dockerImage = runtimeKind === 'docker' ? resolveDockerImage(input, existing?.dockerImage) : null;
  const containerName = buildContainerName(serviceName, label);
  const composeConfig =
    runtimeKind === 'docker-compose'
      ? parseComposeYamlConfig({
          composeYaml: input.composeYaml ?? existingMeta.composeYaml,
          composeProjectName:
            normalizeTextField(input.composeProjectName) ??
            existingMeta.composeProjectName ??
            buildComposeProjectName(serviceName, label),
        })
      : undefined;
  const composeRouteInfo =
    runtimeKind === 'docker-compose' && composeConfig?.composeYaml
      ? extractComposePublishedRoutes(composeConfig.composeYaml, composeConfig.composeProjectName)
      : { routes: [] as ComposePublishedRoute[], ambiguousServices: [] as string[] };
  const composeRoutes = composeRouteInfo.routes;
  const primaryComposeRoute = composeRoutes[0];
  const appPort =
    runtimeKind === 'docker-compose'
      ? primaryComposeRoute?.port ?? existingAppPort
      : input.appPort ?? existingAppPort ?? 4000;
  if (runtimeKind === 'docker-compose' && !envConfig.dockerNetwork) {
    throw new HttpError(400, 'docker-compose mode requires DOCKER_NETWORK so Switchyard can route to the ingress container');
  }

  if (runtimeKind === 'docker' && !dockerImage) {
    throw new HttpError(400, `Environment ${label} requires a docker image`);
  }
  if (runtimeKind === 'docker-compose' && !composeConfig?.composeYaml) {
    throw new HttpError(400, `Environment ${label} requires docker-compose.yaml content`);
  }
  if (runtimeKind === 'docker-compose' && composeRouteInfo.ambiguousServices.length > 0) {
    throw new HttpError(
      400,
      `Environment ${label} has compose services with multiple candidate ports: ${composeRouteInfo.ambiguousServices.join('; ')}`,
    );
  }
  if (runtimeKind === 'docker-compose' && composeRoutes.length === 0) {
    throw new HttpError(400, `Environment ${label} needs at least one compose service with exactly one exposed port`);
  }

  const metadata = mergeMetadata(existing?.metadata, {
    hostPort,
    publishHostPorts,
    appPort,
    envVars,
    containerName: runtimeKind === 'docker-compose' ? primaryComposeRoute?.alias ?? containerName : containerName,
    runtimeKind,
    composeYaml: composeConfig?.composeYaml,
    composeFile: composeConfig?.composeFile,
    composeProjectName: composeConfig?.composeProjectName,
    composeRoutes: composeRoutes,
  });

  if (!['running', 'stopped', 'missing'].includes(String(metadata.containerState))) {
    metadata.containerState = 'missing';
  }

  return {
    label,
    targetUrl: buildTargetUrl(hostPort, metadata),
    isActive,
    dockerImage,
    metadata,
  };
};

function slotImages(slot: ServiceEnvironment) {
  const saved = slot.releaseId ? getDatabase().prepare<[string], { metadata: string | null }>(
    'SELECT metadata FROM "Deployment" WHERE id = ?',
  ).get(slot.releaseId) : undefined;
  const artifacts = saved?.metadata ? JSON.parse(saved.metadata) as JsonObject : {};
  if (typeof artifacts.sourceCompose === 'string') {
    const doc = YAML.parse(artifacts.sourceCompose) as { services?: Record<string, { image?: string }> };
    return Object.entries(doc.services ?? {}).flatMap(([name, entry]) =>
      typeof entry?.image === 'string' ? [{ name, image: entry.image }] : []);
  }
  const image = typeof artifacts.sourceImage === 'string' ? artifacts.sourceImage : slot.dockerImage;
  return image ? [{ name: '', image }] : [];
}

const serializeService = (service: ServiceWithRelations) => {
  const envRecords = service.environments ?? [];
  const activityRecords = service.activities ?? [];
  const lastSwitch = getDatabase().prepare<[string], { fromLabel: string | null; fromReleaseId: string | null }>(
    'SELECT fromLabel, fromReleaseId FROM "SwitchEvent" WHERE serviceId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 1',
  ).get(service.id);

  return {
    id: service.id,
    name: service.displayName ?? service.name,
    hostname: service.hostname,
    description: service.description,
    repositoryUrl: service.repositoryUrl,
    healthCheckMode: service.healthCheckMode,
    composeHasHealthcheck: envRecords.some(environment => {
      const metadata = parseMetadata(environment.metadata);
      return metadata.runtimeKind === 'docker-compose' && hasComposeHealthcheck(metadata.composeYaml ?? '');
    }),
    healthEndpoint: service.healthEndpoint,
    registryHost: service.registryHost,
    registryPasswordSet: Boolean(service.registryPassword),
    activeTrafficId: service.activeTrafficId,
    autoFailover: Boolean(service.autoFailover),
    healthFreshnessMs: envConfig.healthCheckIntervalMs * 2,
    previousLiveSlot: lastSwitch?.fromReleaseId && envRecords.some((slot) => slot.releaseId === lastSwitch.fromReleaseId)
      ? lastSwitch.fromLabel : null,
    routes: publicRoutes(service),
    routingStatus: routingStatus(),
    operations: listOperations(service.id),
    createdAt: service.createdAt,
    updatedAt: service.updatedAt,
    environments: envRecords.map((env) => {
      const meta = parseMetadata(env.metadata);
      return {
        id: env.id,
        label: env.label,
        runtimeKind: meta.runtimeKind ?? 'docker',
        targetUrl: env.targetUrl,
        dockerImage: env.dockerImage,
        images: slotImages(env),
        revision: env.revision,
        composeService: meta.composeService ?? null,
        composeProjectName: meta.composeProjectName ?? null,
        composeRoutes: meta.composeRoutes ?? [],
        isActive: env.isActive,
        status: env.status,
        lastLatencyMs: env.lastLatencyMs,
        lastCheckAt: env.lastCheckAt,
        hostPort: meta.hostPort ?? null,
        publishHostPorts: meta.publishHostPorts ?? false,
        appPort: meta.appPort ?? null,
        envKeys: Object.keys(meta.envVars ?? {}).sort(),
        containerState: 'runtimeUnavailable' in env && env.runtimeUnavailable ? 'unknown' as const : meta.containerState ?? 'missing',
        containerName: meta.containerName ?? buildContainerName(service.name, env.label),
      };
    }),
    deployments: service.deployments.map(({ metadata: _metadata, ...deployment }) => deployment),
    activities: activityRecords.map((activity) => ({
      id: activity.id,
      type: activity.type,
      message: activity.message,
      createdAt: activity.createdAt,
      actorId: activity.actorId,
      actorRole: activity.actorRole,
      environmentId: activity.environmentId,
      environmentLabel: activity.environment?.label ?? null,
      metadata: activity.type === 'environment.config.updated' ? null : activity.metadata ?? null,
    })),
  };
};

const syncServiceRuntimeState = async (service: ServiceWithRelations) => {
  if (hasPendingOperation(service.id)) return service;
  await Promise.all(service.environments.map(async (environment) => {
    const meta = parseMetadata(environment.metadata);
    if (!meta.containerName) return;
    const dockerState = await getDockerContainerState(meta.containerName);
    if (hasPendingOperation(service.id)) return;
    if (dockerState === 'unknown') {
      Object.assign(environment, { runtimeUnavailable: true });
      return;
    }
    const normalized: ContainerState = dockerState;
    if (normalized !== meta.containerState) {
      const metadata = mergeMetadata(environment.metadata, { containerState: normalized });
      writeObservedContainerState(environment.id, environment.releaseId, normalized);
      environment.metadata = metadata;
    }
  }));
  return service;
};

const normalizeEnvs = (input: ServiceInput) => {
  const envMap = new Map(input.environments.map((env) => [env.label.toLowerCase(), env]));
  const slotA = envMap.get(SLOT_A_LABEL);
  const slotB = envMap.get(SLOT_B_LABEL);
  if (!slotA || !slotB) {
    throw new HttpError(400, "Service must include both 'slot-a' and 'slot-b' environments");
  }
  return { slotA, slotB };
};

const provisionDocker = async (
  serviceName: string,
  serviceConfig: { registryHost?: string | null },
  environments: ServiceEnvironment[],
  version: string,
  releaseId?: string,
) => {

  for (const env of environments) {
    const parsed = parseMetadata(env.metadata);
    const { appPort, envVars: customEnvVars } = parsed;
    const containerName = parsed.containerName ?? buildContainerName(serviceName, env.label);
    const runtimeKind = parsed.runtimeKind ?? 'docker';
    const publishHostPorts = runtimeKind === 'docker' && parsed.publishHostPorts === true;
    const hostPort = publishHostPorts
      ? parsed.hostPort ?? await reserveHostPort(undefined, gatherUsedPorts())
      : undefined;
    const envVars = {
      ...(customEnvVars ?? {}),
      APP_COLOR: env.label,
      APP_VERSION: version,
    };
    if (runtimeKind === 'docker-compose') {
      if (!parsed.composeYaml || !parsed.composeProjectName || !parsed.composeRoutes?.length) {
        throw new HttpError(400, `Environment ${env.label} is missing compose settings`);
      }
      await ensureDockerComposeProject({
        composeFile: parsed.composeFile,
        composeYaml: parsed.composeYaml,
        projectName: parsed.composeProjectName,
        containerName,
        routes: parsed.composeRoutes,
        env: envVars,
        network: envConfig.dockerNetwork || undefined,
      }).catch((error) => {
        console.error(`[COMPOSE] Failed to start ${parsed.composeProjectName}`, error);
        throw new HttpError(500, error instanceof Error ? error.message : `Failed to start compose stack for ${env.label}`);
      });
    } else {
      if (!appPort) continue;
      if (!env.dockerImage) continue;
      const runtimeImage = resolveRuntimeDockerImage(env.dockerImage, serviceConfig.registryHost);
      await ensureDockerContainer({
        name: containerName,
        image: runtimeImage,
        hostPort,
        containerPort: appPort,
        env: {
          ...envVars,
          PORT: `${appPort}`,
          APP_PORT: `${appPort}`,
        },
        network: envConfig.dockerNetwork || undefined,
        preparedImage: true,
      }).catch((error) => {
        console.error(`[DOCKER] Failed to start ${containerName}`, error);
        throw new HttpError(500, `Failed to start docker container for ${env.label}`);
      });
    }

    const updatedMetadata = mergeMetadata(env.metadata, {
      hostPort,
      publishHostPorts,
      appPort,
      containerState: 'running',
      containerName,
    });

    updateEnvironment(env.id, {
      metadata: updatedMetadata,
      targetUrl: buildTargetUrl(hostPort, updatedMetadata),
      dockerImage: env.dockerImage,
      revision: version,
      releaseId,
    });
  }
};

const reloadServiceOrThrow = async (serviceId: string) => {
  const next = findServiceWithHistory(serviceId);
  if (!next) {
    throw new HttpError(500, 'Failed to reload service state');
  }
  return syncServiceRuntimeState(next);
};

function composeServices(source: string) {
  let doc: { services?: Record<string, Record<string, unknown>>; include?: unknown };
  try { doc = YAML.parse(source); } catch { throw new HttpError(400, 'Compose YAML is invalid.'); }
  if (!doc?.services || typeof doc.services !== 'object' || Array.isArray(doc.services)) {
    throw new HttpError(400, 'Compose needs a services mapping.');
  }
  if (doc.include) throw new HttpError(400, 'Inline Compose includes before uploading.');
  for (const [name, service] of Object.entries(doc.services)) {
    if (!service || typeof service.image !== 'string' || service.image.includes('$' + '{') || service.build || service.extends) {
      throw new HttpError(400, `${name} needs an explicit prebuilt image. Inline external files and build images before uploading.`);
    }
    try { validateComposeEnvFile(service, name); }
    catch (error) { throw new HttpError(400, (error as Error).message); }
    const ports = extractComposeServicePorts(service);
    if (ports.some((port) => port > 65535)) throw new HttpError(400, `${name} has an invalid port.`);
    if (service.ports) {
      service.expose = ports;
      delete service.ports;
    }
  }
  return doc;
}

export function previewService(input: ServiceInput) {
  const displayName = input.name.trim();
  const name = sanitizeName(displayName).slice(0, 32).replace(/-$/, '');
  if (displayName.length < 2 || displayName.length > 120 || !name) {
    throw new HttpError(400, 'Choose an app name of 2–120 characters containing letters or numbers.');
  }
  if (serviceNameExists(name)) throw new HttpError(409, `App '${name}' already exists.`);
  let hostname: string;
  try { hostname = normalizeHostname(input.hostname); hostnameFamily(hostname); }
  catch (error) { throw new HttpError(400, (error as Error).message); }
  const { slotA: slot, slotB } = normalizeEnvs(input);
  if (!envConfig.dockerNetwork && input.environments.some(environment =>
    (environment.runtimeKind ?? 'docker') === 'docker' && !environment.publishHostPorts)) {
    throw new HttpError(400, 'Configure DOCKER_NETWORK or enable host port publishing for image slots.');
  }
  if (input.healthCheckMode === 'endpoint' && !input.healthEndpoint) throw new HttpError(400, 'Enter a health check path.');
  let endpoints = [hostname];
  if (slot.runtimeKind === 'docker-compose') {
    if (!envConfig.dockerNetwork) throw new HttpError(400, 'Configure the shared DOCKER_NETWORK before deploying Compose.');
    composeServices(slot.composeYaml ?? '');
    const { routes, ambiguousServices } = extractComposePublishedRoutes(slot.composeYaml ?? '', name);
    if (ambiguousServices.length || !routes.length) throw new HttpError(400, 'Expose one port per HTTP service in the Compose file.');
    try {
      endpoints = routes.length > 1 ? routes.map(route => endpointHostname(hostname, route.serviceName)) : [hostname];
      endpoints.forEach(hostnameFamily);
    } catch (error) { throw new HttpError(400, (error as Error).message); }
    if (new Set(endpoints).size !== endpoints.length) {
      throw new HttpError(400, 'Compose routing names must be distinct.');
    }
  }
  const candidate = { id: '', name, hostname, environments: [slot, slotB].map(item => ({
    metadata: { composeRoutes: item.runtimeKind === 'docker-compose' ? extractComposePublishedRoutes(item.composeYaml ?? '', name).routes : [] },
  })) };
  assertHostnameAvailable(candidate);
  return { name: displayName, hostname, routes: endpoints.map(endpoint => ({ live: publicUrl(endpoint), preview: publicUrl(`staging-${endpoint}`) })) };
}

export const registerService = async (input: ServiceInput, actor: ActorUser) => {
  requireRole(actor.role, ['admin', 'operator']);
  previewService(input);
  const normalizedName = sanitizeName(input.name.trim()).slice(0, 32).replace(/-$/, '');
  if (!normalizedName) {
    throw new HttpError(400, 'Service name is required');
  }
  const { slotA, slotB } = normalizeEnvs(input);
  const usedPorts = gatherUsedPorts();
  const slotARecord = await buildEnvRecord({
    serviceName: normalizedName,
    label: SLOT_A_LABEL,
    input: slotA,
    usedPorts,
    isActive: false,
  });
  const slotBRecord = await buildEnvRecord({
    serviceName: normalizedName,
    label: SLOT_B_LABEL,
    input: slotB,
    usedPorts,
    isActive: false,
  });

  const service = await serializeRouteMutation(() => {
    previewService(input); // Recheck ownership under the shared routing lock.
    return createService({
      name: normalizedName,
      displayName: input.name.trim(),
      hostname: normalizeHostname(input.hostname),
      description: input.description,
      repositoryUrl: input.repositoryUrl,
      healthCheckMode: normalizeHealthCheckMode(input.healthCheckMode, input.healthEndpoint),
      healthEndpoint: input.healthEndpoint,
      registryHost: normalizeTextField(input.registryHost),
      registryUsername: normalizeTextField(input.registryUsername),
      registryPassword: normalizeTextField(input.registryPassword),
    }, [slotARecord, slotBRecord]);
  });
  if (!service) throw new HttpError(409, `Service '${normalizedName}' already exists`);

  const hydrated = await reloadServiceOrThrow(service.id);
  eventBus.emitEvent({ type: 'service.updated', payload: { id: hydrated.id } });
  void safeRegenerateCaddy(`service register (${service.name})`);
  await logActivity({
    serviceId: hydrated.id,
    actor,
    type: 'service.created',
    message: `Created service ${hydrated.displayName ?? hydrated.name} with slot-a/slot-b`,
  });
  return serializeService(hydrated);
};

export function getSlotReleaseSource(serviceId: string, label: string, actor: ActorUser) {
  requireRole(actor.role, ['admin', 'operator']);
  const service = findServiceWithHistory(serviceId);
  if (!service) throw new HttpError(404, 'App not found.');
  const slot = service.environments.find(environment => environment.label === label);
  if (!slot) throw new HttpError(404, 'Slot not found.');
  const metadata = parseMetadata(slot.metadata);
  const release = service.deployments.find(deployment => deployment.id === slot.releaseId);
  const artifacts = cloneMetadata(release?.metadata ?? null);
  return {
    composeYaml: typeof artifacts.sourceCompose === 'string' ? artifacts.sourceCompose : metadata.composeYaml ?? null,
    dockerImage: typeof artifacts.sourceImage === 'string' ? artifacts.sourceImage : slot.dockerImage,
    appPort: metadata.appPort ?? null,
  };
}

export const getServiceDetails = async (id: string) => {
  const service = findServiceWithHistory(id);
  if (!service) throw new HttpError(404, 'App not found.');
  return serializeService(await syncServiceRuntimeState(service));
};

export const listServices = async () => {
  const services = listServicesWithHistory();
  await Promise.all(services.map((service) => syncServiceRuntimeState(service)));
  return services.map(serializeService);
};

export const updateServiceConfig = async (input: UpdateServiceInput, actor: ActorUser) => {
  requireRole(actor.role, ['admin', 'operator']);

  const service = findService(input.serviceId);
  if (!service) throw new HttpError(404, 'Service not found');

  const environmentUpdates: { id: string; changes: EnvironmentChanges }[] = [];
  if (hasPendingOperation(service.id)) throw new HttpError(409, 'Wait for the current operation to finish.');
  const serviceUpdateData: ServiceChanges = {};
  if (input.hostname !== undefined) {
    try { serviceUpdateData.hostname = normalizeHostname(input.hostname); }
    catch (error) { throw new HttpError(400, (error as Error).message); }
    if (serviceUpdateData.hostname === service.hostname) delete serviceUpdateData.hostname;
  }
  if (input.autoFailover !== undefined) serviceUpdateData.autoFailover = input.autoFailover ? 1 : 0;
  if (input.autoFailover && (input.healthCheckMode ?? service.healthCheckMode) === 'disabled') {
    throw new HttpError(400, 'Configure a health check before enabling automatic failover.');
  }
  if (input.healthCheckMode === 'disabled') serviceUpdateData.autoFailover = 0;
  const serviceMetadataChanges: string[] = serviceUpdateData.hostname ? ['hostname'] : [];
  const envChangeLogs: Array<{
    environmentId: string;
    label: string;
    details: string[];
    metadata: Record<string, unknown>;
  }> = [];

  const { registryHost: currentRegistryHost, registryUsername: currentRegistryUsername,
    registryPassword: currentRegistryPassword } = service;

  if (typeof input.description !== 'undefined' && input.description !== service.description) {
    serviceUpdateData.description = input.description;
    serviceMetadataChanges.push('description');
  }
  if (typeof input.repositoryUrl !== 'undefined' && input.repositoryUrl !== service.repositoryUrl) {
    serviceUpdateData.repositoryUrl = input.repositoryUrl;
    serviceMetadataChanges.push('repositoryUrl');
  }
  const currentHealthCheckMode = service.healthCheckMode;
  if (typeof input.healthCheckMode === 'undefined' && typeof input.healthEndpoint !== 'undefined') {
    const inferredHealthCheckMode = normalizeHealthCheckMode(undefined, input.healthEndpoint);
    if (inferredHealthCheckMode !== currentHealthCheckMode) {
      serviceUpdateData.healthCheckMode = inferredHealthCheckMode;
      serviceMetadataChanges.push('healthCheckMode');
    }
  }
  if (typeof input.healthCheckMode !== 'undefined') {
    const nextHealthCheckMode = normalizeHealthCheckMode(input.healthCheckMode, input.healthEndpoint ?? service.healthEndpoint ?? undefined);
    if (nextHealthCheckMode !== currentHealthCheckMode) {
      serviceUpdateData.healthCheckMode = nextHealthCheckMode;
      serviceMetadataChanges.push('healthCheckMode');
    }
  }
  if (typeof input.healthEndpoint !== 'undefined' && input.healthEndpoint !== service.healthEndpoint) {
    serviceUpdateData.healthEndpoint = input.healthEndpoint;
    serviceMetadataChanges.push('healthEndpoint');
  }
  if (typeof input.registryHost !== 'undefined') {
    const nextRegistryHost = normalizeTextField(input.registryHost) ?? null;
    if (nextRegistryHost !== currentRegistryHost) {
      serviceUpdateData.registryHost = nextRegistryHost;
      serviceMetadataChanges.push('registryHost');
    }
  }
  const incomingRegistryUsername = typeof input.registryUsername !== 'undefined';
  const incomingRegistryPassword = typeof input.registryPassword !== 'undefined';
  let nextRegistryUsername = currentRegistryUsername;
  let nextRegistryPassword = currentRegistryPassword;
  if (incomingRegistryUsername) {
    nextRegistryUsername = normalizeTextField(input.registryUsername) ?? null;
  }
  if (incomingRegistryPassword) {
    nextRegistryPassword = normalizeTextField(input.registryPassword) ?? null;
  }
  if (incomingRegistryUsername && !incomingRegistryPassword && nextRegistryUsername === null) {
    // Clearing username should also clear any previously stored password.
    nextRegistryPassword = null;
  }
  if (incomingRegistryPassword && !incomingRegistryUsername && nextRegistryPassword === null) {
    // Clearing password should also clear any previously stored username.
    nextRegistryUsername = null;
  }
  const hasRegistryUsername = Boolean(nextRegistryUsername);
  const hasRegistryPassword = Boolean(nextRegistryPassword);
  if (hasRegistryUsername !== hasRegistryPassword) {
    throw new HttpError(400, 'Registry username and password must both be provided');
  }
  if (nextRegistryUsername !== currentRegistryUsername) {
    serviceUpdateData.registryUsername = nextRegistryUsername;
    serviceMetadataChanges.push('registryUsername');
  }
  if (nextRegistryPassword !== currentRegistryPassword) {
    serviceUpdateData.registryPassword = nextRegistryPassword;
    serviceMetadataChanges.push('registryPassword');
  }

  if (input.environments) {
    for (const envInput of input.environments) {
      const target = service.environments.find((env) => env.label === envInput.label);
      if (!target) {
        throw new HttpError(404, `Environment ${envInput.label} not found`);
      }

      const metadataPatch: Record<string, JsonValue | undefined> = {};
      const parsed = parseMetadata(target.metadata);
      const nextRuntimeKind = normalizeRuntimeKind(envInput.runtimeKind ?? parsed.runtimeKind);
      const envChangeDetails: string[] = [];
      const envMetadata: Record<string, unknown> = {};
      const currentRuntimeKind = parsed.runtimeKind ?? 'docker';

      if (nextRuntimeKind !== currentRuntimeKind) {
        throw new HttpError(400, `Runtime is fixed after init for ${envInput.label}`);
      }

      if (
        typeof envInput.dockerImage === 'string' &&
        envInput.dockerImage.length > 0 &&
        envInput.dockerImage !== target.dockerImage
      ) {
        throw new HttpError(400, `Image is fixed after init for ${envInput.label}; use deployments instead`);
      }

      if (typeof envInput.composeYaml === 'string' && envInput.composeYaml.trim().length > 0 && envInput.composeYaml.trim() !== (parsed.composeYaml ?? '').trim()) {
        throw new HttpError(400, `docker-compose.yaml is fixed after init for ${envInput.label}`);
      }

      if (
        typeof envInput.composeProjectName === 'string' &&
        envInput.composeProjectName.trim() !== '' &&
        envInput.composeProjectName.trim() !== (parsed.composeProjectName ?? buildComposeProjectName(service.name, target.label))
      ) {
        throw new HttpError(400, `Compose project name is fixed after init for ${envInput.label}`);
      }

      if (typeof envInput.publishHostPorts === 'boolean' && envInput.publishHostPorts !== (parsed.publishHostPorts ?? false)) {
        if (nextRuntimeKind !== 'docker' && envInput.publishHostPorts) {
          throw new HttpError(400, 'Host port publishing applies only to Docker image slots.');
        }
        if (!envInput.publishHostPorts && !envConfig.dockerNetwork) {
          throw new HttpError(400, 'Configure DOCKER_NETWORK before disabling host port publishing.');
        }
        metadataPatch.publishHostPorts = envInput.publishHostPorts;
        envChangeDetails.push(`host port publishing ${envInput.publishHostPorts ? 'enabled' : 'disabled'} for the next slot recreation`);
        envMetadata.publishHostPorts = envInput.publishHostPorts;
      }

      if (nextRuntimeKind === 'docker' && typeof envInput.appPort === 'number' && envInput.appPort !== parsed.appPort) {
        if (parsed.containerState === 'running') {
          throw new HttpError(400, `Stop ${envInput.label} before changing APP_PORT`);
        }
        metadataPatch.appPort = envInput.appPort;
        envChangeDetails.push(`APP_PORT ${parsed.appPort ?? 'n/a'} -> ${envInput.appPort}`);
        envMetadata.appPort = envInput.appPort;
      }

      if (Object.prototype.hasOwnProperty.call(envInput, 'envVars') && !sameEnvVars(envInput.envVars, parsed.envVars)) {
        if (parsed.containerState === 'running') {
          throw new HttpError(400, `Stop ${envInput.label} before changing env vars`);
        }
        const nextEnvVars = { ...parsed.envVars, ...normalizeEnvVars(envInput.envVars) };
        metadataPatch.envVars = nextEnvVars;
        envChangeDetails.push('environment variables updated');
        envMetadata.envKeys = Object.keys(nextEnvVars);
      }

      if (envInput.removeEnvVars?.length) {
        if (parsed.containerState === 'running') throw new HttpError(400, 'Stop the slot before removing environment variables.');
        const remaining = { ...parsed.envVars, ...normalizeEnvVars(envInput.envVars) };
        for (const key of envInput.removeEnvVars) delete remaining[key];
        metadataPatch.envVars = remaining;
        envChangeDetails.push('environment variables removed');
      }

      if (envChangeDetails.length > 0) {
        environmentUpdates.push({ id: target.id, changes: { metadata: mergeMetadata(target.metadata, metadataPatch) } });
        envChangeLogs.push({
          environmentId: target.id,
          label: target.label,
          details: envChangeDetails,
          metadata: envMetadata,
        });
      }
    }
  }

  if (Object.keys(serviceUpdateData).length || environmentUpdates.length > 0) {
    if (serviceUpdateData.hostname) {
      const operation = beginOperation(service.id, 'configure', null, 'Updating app hostname');
      try {
        const commit = () => updateServiceConfiguration(service.id, serviceUpdateData, environmentUpdates);
        if (environmentUpdates.length) {
          const environments = service.environments.map(slot => ({ ...slot, ...environmentUpdates.find(update => update.id === slot.id)?.changes }));
          await applyHostnameChange(service.id, serviceUpdateData.hostname, commit, environments);
        } else await applyHostnameChange(service.id, serviceUpdateData.hostname, commit);
        operation.succeed();
      } catch (error) { operation.fail((error as Error).message); throw error; }
    } else updateServiceConfiguration(service.id, serviceUpdateData, environmentUpdates);
  }

  if (serviceMetadataChanges.length > 0) {
    await logActivity({
      serviceId: service.id,
      actor,
      type: 'service.metadata.updated',
      message: `Updated ${serviceMetadataChanges.join(', ')}`,
      metadata: { fields: serviceMetadataChanges },
    });
  }

  for (const change of envChangeLogs) {
    await logActivity({
      serviceId: service.id,
      environmentId: change.environmentId,
      actor,
      type: 'environment.config.updated',
      message: `Updated ${change.label} slot (${change.details.join(', ')})`,
      metadata: { fields: change.details, ...change.metadata },
    });
  }

  const updated = await reloadServiceOrThrow(service.id);
  eventBus.emitEvent({ type: 'service.updated', payload: { id: updated.id } });
  if (!serviceUpdateData.hostname) void safeRegenerateCaddy(`service config update (${updated.name})`);
  return serializeService(updated);
};

async function verifyRelease(service: ServiceWithRelations | NonNullable<ReturnType<typeof findService>>, slot: ServiceEnvironment) {
  const metadata = parseMetadata(slot.metadata);
  if (!metadata.containerName) throw new Error('The preview container is missing.');
  for (let attempt = 0; attempt < 12; attempt++) {
    if (await getDockerContainerState(metadata.containerName) === 'running') {
      if (service.healthCheckMode === 'disabled') return 'unknown';
      if (service.healthCheckMode === 'container') {
        const status = await inspectDockerContainerHealth(metadata.containerName);
        if (status === 'healthy') return 'healthy';
        if (status === 'no-healthcheck') return 'unknown';
      } else if (service.healthEndpoint) {
        const url = new URL(service.healthEndpoint, slot.targetUrl);
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
          await response.body?.cancel();
          if (response.ok) return 'healthy';
        } catch { /* Let the preview finish starting. */ }
      }
    }
    await delay(800);
  }
  throw new Error('The preview did not pass its readiness check. Inspect the slot logs.');
}

export const deployVersion = async (input: DeploymentInput, actor: ActorUser) => {
  requireRole(actor.role, ['admin', 'operator']);
  const service = findService(input.serviceId);
  if (!service) throw new HttpError(404, 'App not found.');
  const target = service.environments.find((slot) => slot.label === input.environmentLabel);
  if (!target) throw new HttpError(404, 'Slot not found.');
  if (!service.hostname) throw new HttpError(400, 'Set the production hostname in App settings before deploying.');
  if (target.isActive) {
    const metadata = parseMetadata(target.metadata);
    const state = metadata.containerName ? await getDockerContainerState(metadata.containerName) : 'unknown';
    if (state !== 'stopped') throw new HttpError(409, 'Stop the production slot before deploying here, or deploy to staging.');
  }
  if (input.bothSlots && service.activeTrafficId) {
    throw new HttpError(409, 'Move live traffic before deploying to both slots.');
  }
  const targets = input.bothSlots ? service.environments : [target];
  const version = input.version?.trim() || (input.dockerImage
    ? input.dockerImage.trim() : 'Compose ' + new Date().toISOString());
  const previous = parseMetadata(target.metadata);
  const runtimeKind = previous.runtimeKind ?? 'docker';
  const compose = runtimeKind === 'docker-compose';
  const composeSource = input.composeYaml;
  if (compose && !composeSource) throw new HttpError(400, 'Provide the Compose revision.');
  if (!compose && !input.dockerImage) throw new HttpError(400, 'Provide the Docker image.');
  if (composeSource) {
    composeServices(composeSource);
    const { routes, ambiguousServices } = extractComposePublishedRoutes(composeSource, service.name);
    let names: string[];
    try {
      names = routes.map(route => endpointHostname(service.hostname!, routes.length > 1 ? route.serviceName : undefined));
      names.forEach(hostnameFamily);
    } catch (error) { throw new HttpError(400, (error as Error).message); }
    if (ambiguousServices.length || !routes.length || new Set(names).size !== names.length) {
      throw new HttpError(400, 'Expose one port per routed service and use distinct service names.');
    }
  }
  const operation = beginOperation(service.id, 'deploy', input.bothSlots ? null : target.label, 'Resolving images');
  const requested: JsonObject = {
    bothSlots: input.bothSlots ?? false,
    sourceImage: input.dockerImage ?? null,
    sourceCompose: composeSource ?? null,
    envVars: previous.envVars ?? {},
    appPort: input.appPort ?? previous.appPort ?? null,
  };
  const id = addDeployment({ serviceId: service.id, environmentId: target.id,
    version, status: 'deploying', dockerImage: input.dockerImage ?? null,
    metadata: requested, initiatedById: actor.id });
  void (async () => {
    let artifacts = requested;
    let touched = false;
    let verified = false;
    let deploymentId = id;
    let deployingSlot = target;
    try {
      let composeYaml = composeSource;
      let image = input.dockerImage;
      if (composeYaml) {
        const doc = composeServices(composeYaml);
        const images: JsonObject = {};
        for (const [name, entry] of Object.entries(doc.services!)) {
          const resolved = await resolveReleaseImage(entry.image as string, buildRegistryAuth(service));
          images[name] = resolved;
          entry.image = resolved;
          entry.pull_policy = 'never';
        }
        artifacts = { ...requested, images };
        composeYaml = YAML.stringify(doc);
      } else if (image) {
        image = await resolveReleaseImage(resolveRuntimeDockerImage(image, service.registryHost), buildRegistryAuth(service));
        artifacts = { ...requested, image };
      }
      for (const candidate of targets) {
        deployingSlot = candidate;
        touched = false;
        verified = false;
        deploymentId = candidate.id === target.id ? id : addDeployment({
          serviceId: service.id, environmentId: candidate.id, version,
          status: 'deploying', dockerImage: input.dockerImage ?? null, metadata: requested, initiatedById: actor.id,
        });
        operation.step('Starting ' + candidate.label);
        await serializeRouteMutation(async () => {
          const record = await buildEnvRecord({
            serviceName: service.name, label: candidate.label, existing: candidate, usedPorts: gatherUsedPorts(candidate.id),
            isActive: candidate.isActive, input: { label: candidate.label, runtimeKind, composeYaml, dockerImage: image, appPort: input.appPort },
          });
          const current = findService(service.id)!;
          assertHostnameAvailable({ ...current, environments: current.environments.map(slot => slot.id === candidate.id ? { ...slot, ...record } : slot) });
          touched = true;
          updateEnvironmentHealth(candidate.id, 'unknown');
          await provisionDocker(service.name, service, [{ ...candidate, ...record }], version, deploymentId);
        });
        operation.step('Verifying ' + candidate.label + ' health');
        const slot = findService(service.id)?.environments.find((item) => item.id === candidate.id);
        if (!slot) throw new Error('The preview slot no longer exists.');
        const health = await verifyRelease(service, slot);
        updateEnvironmentHealth(slot.id, health);
        verified = true;
        operation.step('Applying ' + candidate.label + ' route');
        await regenerateCaddyfile();
        finishDeployment(deploymentId, health === 'healthy' ? 'healthy' : 'unverified', artifacts);
      }
      if (input.bothSlots) {
        const production = findService(service.id)?.environments.find((slot) => slot.label === 'slot-a');
        if (!production) throw new Error('Slot A is missing.');
        operation.step('Routing production traffic to Slot A');
        await applyTrafficChange({ serviceId: service.id, environmentId: production.id }, () => {
          getDatabase().transaction(() => {
            setActiveEnvironment(service.id, production, {
              reason: 'Initial deployment', initiatedBy: actor.id,
            });
          }).immediate();
        });
      }
      operation.succeed();
      await logActivity({ serviceId: service.id, environmentId: target.id, actor, type: 'deployment.ready',
        message: `Revision ${version} deployed to ${targets.map(slot => slot.label).join(', ')}` });
    } catch (error) {
      if (touched && !verified) updateEnvironmentHealth(deployingSlot.id, 'unhealthy');
      finishDeployment(deploymentId, 'failing', artifacts);
      operation.fail(error instanceof Error ? error.message : 'Deployment failed.');
    }
  })();
  return { id };
};

export async function retryDeployment(serviceId: string, actor: ActorUser) {
  requireRole(actor.role, ['admin', 'operator']);
  const service = findServiceWithHistory(serviceId);
  if (!service) throw new HttpError(404, 'App not found.');
  const previous = service.deployments[0];
  const slot = service.environments.find((environment) => environment.id === previous?.environmentId);
  if (!previous || previous.status !== 'failing' || !slot) {
    throw new HttpError(409, 'There is no failed deployment to retry.');
  }
  const source = cloneMetadata(previous.metadata);
  return deployVersion({
    serviceId, environmentLabel: slot.label, version: previous.version,
    bothSlots: source.bothSlots === true,
    dockerImage: typeof source.sourceImage === 'string' ? source.sourceImage : undefined,
    composeYaml: typeof source.sourceCompose === 'string' ? source.sourceCompose : undefined,
    appPort: typeof source.appPort === 'number' ? source.appPort : undefined,
  }, actor);
}

function requireSlot(input: EnvironmentToggleInput) {
  const service = findService(input.serviceId);
  if (!service) throw new HttpError(404, 'App not found.');
  const slot = service.environments.find((environment) => environment.label === input.environmentLabel);
  if (!slot) throw new HttpError(404, 'Slot not found.');
  return { service, slot, metadata: parseMetadata(slot.metadata) };
}

async function stopRuntime(metadata: ReturnType<typeof parseMetadata>, remove: boolean) {
  if (metadata.runtimeKind === 'docker-compose' && metadata.composeProjectName) {
    const options = { composeFile: metadata.composeFile, composeYaml: metadata.composeYaml, projectName: metadata.composeProjectName };
    await (remove ? removeDockerComposeProject(options) : stopDockerComposeProject(options));
  } else if (metadata.containerName) {
    await (remove ? removeDockerContainer(metadata.containerName) : stopDockerContainer(metadata.containerName));
  }
}

export const startEnvironment = async (input: EnvironmentToggleInput, actor: ActorUser) => {
  requireRole(actor.role, ['admin', 'operator']);
  const { service, slot } = requireSlot(input);
  if (!slot.revision) throw new HttpError(409, 'Deploy a release before starting this slot.');
  const operation = beginOperation(service.id, 'start', slot.label, 'Starting slot');
  try {
    await provisionDocker(service.name, service, [slot], slot.revision);
    operation.step('Verifying slot health');
    const running = findService(service.id)?.environments.find((item) => item.id === slot.id);
    if (!running) throw new Error('The slot no longer exists.');
    updateEnvironmentHealth(slot.id, await verifyRelease(service, running));
    operation.step('Applying routes');
    await regenerateCaddyfile();
    operation.succeed();
  } catch {
    const message = 'Could not start and verify this slot. Check its logs and retry.';
    operation.fail(message);
    throw new HttpError(503, message);
  }
  return getServiceDetails(service.id);
};

async function stopSlot(input: EnvironmentToggleInput, actor: ActorUser, remove: boolean) {
  requireRole(actor.role, ['admin', 'operator']);
  const { service, slot, metadata } = requireSlot(input);
  if (routingStatus() !== 'ready' || (remove && slot.isActive)) {
    throw new HttpError(409, 'Confirm the live route and move traffic off this slot first.');
  }
  if (slot.isActive && input.confirmProductionStop !== true) {
    throw new HttpError(409, 'Confirm stopping the production slot. Live traffic may be interrupted.');
  }
  const operation = beginOperation(service.id, remove ? 'remove' : 'stop', slot.label,
    remove ? 'Removing stopped runtime' : 'Stopping runtime');
  try {
    if (remove && metadata.containerName && await getDockerContainerState(metadata.containerName) === 'running') {
      throw new HttpError(409, 'Stop the slot before removing it.');
    }
    await stopRuntime(metadata, remove);
    updateEnvironment(slot.id, { metadata: mergeMetadata(slot.metadata, { containerState: remove ? 'missing' : 'stopped' }) });
    updateEnvironmentHealth(slot.id, 'unknown');
    operation.succeed();
  } catch (error) {
    const reason = error instanceof HttpError ? error : new HttpError(503, 'Docker could not complete the slot action. Check the runtime and retry.');
    operation.fail(reason.message);
    throw reason;
  }
  return getServiceDetails(service.id);
}

export const stopEnvironment = (input: EnvironmentToggleInput, actor: ActorUser) => stopSlot(input, actor, false);
export const removeEnvironment = (input: EnvironmentToggleInput, actor: ActorUser) => stopSlot(input, actor, true);

export const switchEnvironment = async (input: SwitchInput, actor: ActorUser) => {
  requireRole(actor.role, ['admin', 'operator']);

  const service = findService(input.serviceId);
  if (!service) throw new HttpError(404, 'App not found.');
  const targetEnv = service.environments.find((slot) => slot.label === input.toLabel);
  if (!targetEnv || targetEnv.isActive) throw new HttpError(409, 'Select the preview slot.');
  if (['unhealthy', 'degraded'].includes(targetEnv.status)) throw new HttpError(409, 'The preview failed its health check.');
  const fresh = targetEnv.lastCheckAt && Date.now() - Date.parse(targetEnv.lastCheckAt) <= envConfig.healthCheckIntervalMs * 2;
  if (service.healthCheckMode === 'endpoint' && (targetEnv.status !== 'healthy' || !fresh)) {
    throw new HttpError(409, 'Wait for a successful preview health check.');
  }
  if ((targetEnv.status !== 'healthy' || !fresh) && !input.allowUnverified) {
    throw new HttpError(409, 'Readiness is unverified. Confirm that you want to proceed.');
  }
  const operation = beginOperation(service.id, 'promote', targetEnv.label, 'Checking preview slot');
  const previousSlot = service.environments.find((slot) => slot.isActive);
  const previousActive = previousSlot?.label;
  try {
    const containerName = parseMetadata(targetEnv.metadata).containerName;
    if (!containerName || await getDockerContainerState(containerName) !== 'running') {
      throw new HttpError(409, 'Start the preview slot before promoting it.');
    }
    operation.step('Applying Caddy route');
    await applyTrafficChange({ serviceId: service.id, environmentId: targetEnv.id }, () => {
      getDatabase().transaction(() => {
        setActiveEnvironment(service.id, targetEnv, {
          fromLabel: previousActive, fromReleaseId: previousSlot?.releaseId, reason: input.reason, initiatedBy: actor.id,
        });
        operation.succeed();
      }).immediate();
    });
  } catch (error) {
    if (error instanceof HttpError) { operation.fail(error.message); throw error; }
    const message = routingStatus() === 'uncertain'
      ? 'Routing could not be verified. Reconcile Caddy before stopping either slot.'
      : 'Caddy could not apply the switch. The previous confirmed route was restored.';
    operation.fail(message);
    throw new HttpError(503, message);
  }

  eventBus.emitEvent({
    type: 'service.switched',
    payload: { serviceId: service.id, fromLabel: previousActive, toLabel: targetEnv.label, reason: input.reason },
  });

  await logActivity({
    serviceId: service.id,
    environmentId: targetEnv.id,
    actor,
    type: 'service.switched',
    message: `Routed traffic to ${targetEnv.label} slot${previousActive ? ` (from ${previousActive})` : ''}`,
    metadata: { from: previousActive, reason: input.reason ?? null },
  });

  return serializeService(findServiceWithHistory(service.id)!);
};

export const recordHealth = async (environmentId: string, status: ServiceEnvironment['status'], latencyMs?: number, observedRelease?: string | null) => {
  const environment = updateEnvironmentHealth(environmentId, status, latencyMs, observedRelease);
  if (!environment) return;

  eventBus.emitEvent({
    type: 'environment.health',
    payload: { serviceId: environment.serviceId, environmentId, status, latencyMs },
  });

  return environment;
};

export const deleteService = async (serviceId: string, actor: ActorUser) => {
  requireRole(actor.role, ['admin', 'operator']);

  const service = findService(serviceId);
  if (!service) throw new HttpError(404, 'Service not found');

  if (routingStatus() !== 'ready' && service.activeTrafficId) {
    throw new HttpError(409, 'Reconcile routing before deleting a live app.');
  }
  const operation = beginOperation(serviceId, 'delete', null, 'Removing workloads');
  try {
    for (const environment of service.environments) await stopRuntime(parseMetadata(environment.metadata), true);
    operation.step('Removing routes');
    await applyTrafficChange({ serviceId }, () => deleteServiceRecord(serviceId));
    eventBus.emitEvent({ type: 'service.deleted', payload: { serviceId } });
    return { success: true };
  } catch {
    const message = 'The app could not be fully removed. Check Docker and Caddy, then retry.';
    operation.fail(message);
    throw new HttpError(503, message);
  }
};
