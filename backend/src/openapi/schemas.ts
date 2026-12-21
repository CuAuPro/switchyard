import { z } from 'zod';

import { registry } from './registry.js';

export const ServiceEnvironmentSchema = registry.register(
  'ServiceEnvironment',
  z
    .object({
      id: z.string(),
      label: z.string(),
      runtimeKind: z.enum(['docker', 'docker-compose']).optional(),
      targetUrl: z.string().url(),
      dockerImage: z.string().nullable().optional(),
      revision: z.string().nullable(),
      images: z.array(z.object({ name: z.string(), image: z.string() })),
      composeService: z.string().nullable().optional(),
      composeProjectName: z.string().nullable().optional(),
      composeRoutes: z
        .array(
          z.object({
            serviceName: z.string(),
            port: z.number().int(),
            alias: z.string(),
          }),
        )
        .optional(),
      status: z.enum(['unknown', 'healthy', 'degraded', 'unhealthy', 'draining']),
      isActive: z.boolean(),
      lastLatencyMs: z.number().int().nullable().optional(),
      lastCheckAt: z.string().nullable().optional(),
      hostPort: z.number().int().nullable().optional(),
      publishHostPorts: z.boolean().optional(),
      appPort: z.number().int().nullable().optional(),
      envKeys: z.array(z.string()),
      containerState: z.enum(['running', 'stopped', 'missing', 'unknown']).nullable().optional(),
      containerName: z.string().nullable().optional(),
    })
    .openapi({
      example: {
        id: 'env1',
        label: 'blue',
        runtimeKind: 'docker',
        targetUrl: 'http://sample-blue:4001',
        dockerImage: 'switchyard-sample:latest',
        status: 'healthy',
        isActive: true,
        lastLatencyMs: 32,
        hostPort: 4205,
        appPort: 4000,
        envKeys: ['LOG_LEVEL', 'FEATURE_FLAG_X'],
        revision: 'v1',
        images: [],
        containerState: 'running',
        containerName: 'switchyard-sample-blue',
        composeRoutes: [{ serviceName: 'app1', port: 4000, alias: 'switchyard-sample-slot-b-app1' }],
      },
    }),
);

export const DeploymentSchema = registry.register(
  'Deployment',
  z
    .object({
      id: z.string(),
      version: z.string(),
      status: z.string(),
      createdAt: z.string(),
      environmentId: z.string().nullable().optional(),
      dockerImage: z.string().nullable().optional(),
    })
    .openapi({
      example: {
        id: 'dep_123',
        version: '1.4.0',
        status: 'healthy',
        createdAt: '2026-02-17T18:21:00.000Z',
        environmentId: 'env1',
        dockerImage: 'ghcr.io/acme/sample:1.4.0',
      },
    }),
);

export const ServiceActivitySchema = registry.register(
  'ServiceActivity',
  z
    .object({
      id: z.string(),
      type: z.string(),
      message: z.string(),
      createdAt: z.string(),
      actorId: z.string().nullable().optional(),
      actorRole: z.enum(['viewer', 'operator', 'admin']).nullable().optional(),
      environmentId: z.string().nullable().optional(),
      environmentLabel: z.string().nullable().optional(),
      metadata: z.record(z.string(), z.any()).nullable().optional(),
    })
    .openapi({
      example: {
        id: 'act_123',
        type: 'service.switched',
        message: 'Routed traffic to slot-b',
        createdAt: '2026-02-17T18:21:00.000Z',
      },
    }),
);

export const ServiceSchema = registry.register(
  'Service',
  z
    .object({
      id: z.string(),
      name: z.string(),
      hostname: z.string().nullable(),
      description: z.string().nullable().optional(),
      repositoryUrl: z.string().nullable().optional(),
      healthCheckMode: z.enum(['endpoint', 'container', 'disabled']).optional(),
      composeHasHealthcheck: z.boolean().optional(),
      healthEndpoint: z.string().nullable().optional(),
      registryHost: z.string().nullable().optional(),
      registryPasswordSet: z.boolean().optional(),
      activeTrafficId: z.string().nullable(),
      autoFailover: z.boolean(),
      healthFreshnessMs: z.number(),
      previousLiveSlot: z.string().nullable(),
      routingStatus: z.enum(['checking', 'ready', 'unavailable', 'uncertain']),
      routes: z.array(z.object({
        name: z.string(), kind: z.enum(['live', 'preview', 'slot']), slot: z.string(),
        host: z.string(), url: z.string().url(),
      })),
      operations: z.array(z.object({
        id: z.string(), serviceId: z.string(), kind: z.string(), slot: z.string().nullable(),
        status: z.enum(['pending', 'succeeded', 'failed', 'interrupted']),
        step: z.string(), error: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(),
      })),
      environments: z.array(ServiceEnvironmentSchema),
      deployments: z.array(DeploymentSchema),
      activities: z.array(ServiceActivitySchema),
    })
    .openapi({
      example: {
        id: 'svc1',
        name: 'sample-api',
        description: 'Example service',
        healthCheckMode: 'container',
        registryHost: 'fra.ocir.io',
        registryPasswordSet: true,
        activeTrafficId: 'env2',
        autoFailover: false,
        healthFreshnessMs: 60000,
        previousLiveSlot: null,
        routingStatus: 'ready',
        routes: [],
        operations: [],
        activities: [],
        environments: [
          {
            id: 'env1',
            label: 'slot-a',
            targetUrl: 'http://sample-slot-a:4001',
            status: 'healthy',
            revision: 'v1',
        images: [],
            envKeys: [],
                isActive: false,
          },
          {
            id: 'env2',
            label: 'slot-b',
            targetUrl: 'http://sample-slot-b:4002',
            status: 'healthy',
            revision: 'v1',
        images: [],
            envKeys: [],
                isActive: true,
          },
        ],
        deployments: [],
      },
    }),
);

export const ServicesResponseSchema = registry.register(
  'ServicesResponse',
  z.array(ServiceSchema).openapi({ description: 'List of managed services' }),
);

export const SystemStatsSchema = registry.register(
  'SystemStats',
  z.object({
    timestamp: z.string(),
    host: z.object({
      hostname: z.string(),
      platform: z.string(),
      uptimeSeconds: z.number().int(),
      cpu: z.object({
        cores: z.number().int(),
        usagePercent: z.number().nullable(),
        loadAverage: z.object({
          oneMinute: z.number(),
          fiveMinutes: z.number(),
          fifteenMinutes: z.number(),
        }),
      }),
      memory: z.object({
        totalBytes: z.number(),
        usedBytes: z.number(),
        freeBytes: z.number(),
        usagePercent: z.number().nullable(),
      }),
      disk: z.object({
        totalBytes: z.number().nullable(),
        usedBytes: z.number().nullable(),
        availableBytes: z.number().nullable(),
      }),
    }),
    docker: z.object({
      containers: z.array(
        z.object({
          serviceId: z.string(),
          serviceName: z.string(),
          environmentId: z.string(),
          environmentLabel: z.string(),
          containerName: z.string(),
          dockerImage: z.string().nullable(),
          state: z.enum(['running', 'stopped', 'missing']),
          cpuPercent: z.number().nullable(),
          memUsage: z.string().nullable(),
          memPercent: z.number().nullable(),
          netIO: z.string().nullable(),
          blockIO: z.string().nullable(),
          pids: z.number().nullable(),
        }),
      ),
    }),
  }),
);
