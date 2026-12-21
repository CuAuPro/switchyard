import type { Role } from '../config/env.js';

export type JsonValue = null | boolean | number | string | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };
export type HealthCheckMode = 'endpoint' | 'container' | 'disabled';
export type EnvironmentStatus = 'unknown' | 'healthy' | 'degraded' | 'unhealthy' | 'draining';
export type DeploymentStatus = 'pending' | 'deploying' | 'healthy' | 'unverified' | 'failing' | 'rolled_back';

export type User = {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
};

export type Service = {
  id: string;
  name: string;
  hostname: string | null;
  // Human-readable label returned as name by the API; name above stays a stable runtime identifier.
  displayName: string | null;
  description: string | null;
  repositoryUrl: string | null;
  registryHost: string | null;
  registryUsername: string | null;
  registryPassword: string | null;
  activeTrafficId: string | null;
  healthEndpoint: string | null;
  healthCheckMode: HealthCheckMode;
  autoFailover: 0 | 1;
  createdAt: string;
  updatedAt: string;
};

export type ServiceEnvironment = {
  id: string;
  serviceId: string;
  label: string;
  targetUrl: string;
  dockerImage: string | null;
  isActive: boolean;
  status: EnvironmentStatus;
  lastCheckAt: string | null;
  lastLatencyMs: number | null;
  metadata: JsonValue;
  revision: string | null;
  releaseId: string | null;
};

export type Deployment = {
  id: string;
  serviceId: string;
  environmentId: string | null;
  version: string;
  artifactUrl: string | null;
  dockerImage: string | null;
  status: DeploymentStatus;
  initiatedById: string | null;
  metadata: JsonValue;
  createdAt: string;
  completedAt: string | null;
};

export type ActivityEvent = {
  id: string;
  serviceId: string;
  environmentId: string | null;
  actorId: string | null;
  actorRole: Role | null;
  type: string;
  message: string;
  metadata: JsonValue;
  createdAt: string;
};

export type ServiceWithEnvironments = Service & { environments: ServiceEnvironment[] };
export type ServiceWithRelations = ServiceWithEnvironments & {
  deployments: Deployment[];
  activities: (ActivityEvent & { environment: { id: string; label: string } | null })[];
};
