export type EnvironmentStatus =
  | 'unknown'
  | 'healthy'
  | 'degraded'
  | 'unhealthy'
  | 'draining';
export type ContainerState = 'running' | 'stopped' | 'missing' | 'unknown';
export type UserRole = 'viewer' | 'operator' | 'admin';
export type RuntimeKind = 'docker' | 'docker-compose';
export type HealthCheckMode = 'endpoint' | 'container' | 'disabled';

export interface ServiceEnvironment {
  id: string;
  label: string;
  runtimeKind?: RuntimeKind;
  targetUrl: string;
  status: EnvironmentStatus;
  revision?: string | null;
  images?: { name: string; image: string }[];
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
  publishHostPorts?: boolean;
  appPort: number | null;
  envKeys?: string[];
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
  hostname: string | null;
  description?: string | null;
  repositoryUrl?: string | null;
  healthCheckMode?: HealthCheckMode | null;
  composeHasHealthcheck?: boolean;
  healthEndpoint?: string | null;
  registryHost?: string | null;
  registryPasswordSet?: boolean;
  activeTrafficId?: string | null;
  autoFailover: boolean;
  healthFreshnessMs: number;
  previousLiveSlot?: string | null;
  routingStatus: 'checking' | 'ready' | 'unavailable' | 'uncertain';
  routes: AppRoute[];
  operations: Operation[];
  environments: ServiceEnvironment[];
  deployments: Deployment[];
  activities: ServiceActivity[];
}

export interface AppRoute {
  name: string;
  kind: 'live' | 'preview' | 'slot';
  slot: string;
  url: string;
}

export interface Operation {
  id: string;
  kind: string;
  slot: string | null;
  status: 'pending' | 'succeeded' | 'failed' | 'interrupted';
  step: string;
  error: string | null;
  createdAt: string;
}
