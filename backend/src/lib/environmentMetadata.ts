import type { JsonObject, JsonValue } from '../db/models.js';

export type ContainerState = 'running' | 'stopped' | 'missing';
export type RuntimeKind = 'docker' | 'docker-compose';

export type EnvironmentMetadata = {
  hostPort?: number;
  publishHostPorts?: boolean;
  appPort?: number;
  containerState?: ContainerState;
  containerName?: string;
  envVars?: Record<string, string>;
  runtimeKind?: RuntimeKind;
  composeYaml?: string;
  composeFile?: string;
  composeService?: string;
  composeProjectName?: string;
  composeRoutes?: Array<{
    serviceName: string;
    port: number;
    alias: string;
  }>;
};

export const parseEnvironmentMetadata = (
  metadata: JsonValue | null | undefined,
): EnvironmentMetadata => {
  const value = (metadata as JsonObject | null) ?? null;
  const hostPort = typeof value?.hostPort === 'number' ? value.hostPort : undefined;
  const appPort = typeof value?.appPort === 'number' ? value.appPort : undefined;
  const containerState =
    value?.containerState === 'running' || value?.containerState === 'stopped' || value?.containerState === 'missing'
      ? value.containerState
      : undefined;
  const containerName = typeof value?.containerName === 'string' ? value.containerName : undefined;
  const runtimeKind =
    value?.runtimeKind === 'docker' || value?.runtimeKind === 'docker-compose'
      ? value.runtimeKind
      : undefined;
  const composeYaml = typeof value?.composeYaml === 'string' ? value.composeYaml : undefined;
  const composeFile = typeof value?.composeFile === 'string' ? value.composeFile : undefined;
  const composeService = typeof value?.composeService === 'string' ? value.composeService : undefined;
  const composeProjectName =
    typeof value?.composeProjectName === 'string' ? value.composeProjectName : undefined;
  const composeRoutes = Array.isArray(value?.composeRoutes)
    ? value.composeRoutes.flatMap((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
        const route = entry as Record<string, unknown>;
        return typeof route.serviceName === 'string' &&
          typeof route.alias === 'string' &&
          typeof route.port === 'number'
          ? [{ serviceName: route.serviceName, alias: route.alias, port: route.port }]
          : [];
      })
    : undefined;
  let envVars: Record<string, string> | undefined;
  if (value?.envVars && typeof value.envVars === 'object' && !Array.isArray(value.envVars)) {
    const parsed: Record<string, string> = {};
    for (const [key, envValue] of Object.entries(value.envVars as Record<string, unknown>)) {
      if (key && typeof envValue === 'string') {
        parsed[key] = envValue;
      }
    }
    if (Object.keys(parsed).length > 0) {
      envVars = parsed;
    }
  }
  return {
    hostPort,
    publishHostPorts: value?.publishHostPorts === true,
    appPort,
    containerState,
    containerName,
    envVars,
    runtimeKind,
    composeYaml,
    composeFile,
    composeService,
    composeProjectName,
    composeRoutes,
  };
};
