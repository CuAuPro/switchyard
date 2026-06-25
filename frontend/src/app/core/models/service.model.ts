export type EnvironmentStatus = 'unknown' | 'healthy' | 'degraded' | 'unhealthy' | 'draining';
export type ContainerState = 'running' | 'stopped';
export type UserRole = 'viewer' | 'operator' | 'admin';
export type RuntimeKind = 'docker' | 'docker-compose';
export type HealthCheckMode = 'endpoint' | 'container' | 'disabled';

export interface ServiceEnvironment {
  id: string;
  label: string;
  runtimeKind?: RuntimeKind;
  targetUrl: string;
  status: EnvironmentStatus;
  weightPercent: number;
  isActive: boolean;
  lastLatencyMs?: number | null;
  dockerImage?: string | null;
  composeYaml?: string | null;
  composeService?: string | null;
  composeProjectName?: string | null;
  composeRoutes?: Array<{
    serviceName: string;
    port: number;
    alias: string;
  }>;
  hostPort: number | null;
  appPort: number | null;
  envVars?: Record<string, string>;
  containerState: ContainerState;
  containerName: string;
  lastCheckAt?: string | null;
}

export interface ServiceActivity {
  id: string;
  type: string;
  message: string;
  createdAt: string;
  actorId?: string | null;
  actorRole?: UserRole | null;
  environmentId?: string | null;
  environmentLabel?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface Deployment {
  id: string;
  version: string;
  createdAt: string;
  status: string;
  environmentId?: string | null;
  dockerImage?: string | null;
}

export interface Service {
  id: string;
  name: string;
  description?: string | null;
  repositoryUrl?: string | null;
  healthCheckMode?: HealthCheckMode | null;
  healthEndpoint?: string | null;
  registryHost?: string | null;
  registryUsername?: string | null;
  registryPasswordSet?: boolean;
  activeTrafficId?: string | null;
  environments: ServiceEnvironment[];
  deployments: Deployment[];
  activities: ServiceActivity[];
}
