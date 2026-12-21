import { normalizeHostname, hostnameFamily } from '../lib/hostnames.js';
import { z } from 'zod';
import YAML from 'yaml';

import { registry } from '../openapi/registry.js';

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

const extractComposePublishedServices = (composeYaml: string) => {
  const parsed = YAML.parse(composeYaml);
  const services =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>).services
      : undefined;
  if (!services || typeof services !== 'object' || Array.isArray(services)) {
    return { services: undefined, routableServices: [] as string[], ambiguousServices: [] as string[] };
  }

  const routableServices: string[] = [];
  const ambiguousServices: string[] = [];
  for (const [serviceName, rawConfig] of Object.entries(services as Record<string, unknown>)) {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) continue;
    const ports = extractComposeServicePorts(rawConfig as Record<string, unknown>);
    if (ports.length === 1) {
      routableServices.push(serviceName);
    } else if (ports.length > 1) {
      ambiguousServices.push(`${serviceName} (${ports.join(', ')})`);
    }
  }

  return { services, routableServices, ambiguousServices };
};

const healthEndpointField = z
  .string()
  .min(1)
  .refine(
    (value) => {
      const trimmed = value.trim();
      if (trimmed.length === 0) return false;
      return /^\/(?!\/)/.test(trimmed) && !/[\s\\]/.test(trimmed);
    },
    { message: 'Use a health check path starting with /, such as /healthz.' },
  );

const envVarsField = z.record(z.string(), z.string());
const registryField = z.string().trim().min(1);
const healthCheckModeField = z.enum(['endpoint', 'container', 'disabled']);
const runtimeKindField = z.enum(['docker', 'docker-compose']);
const composeYamlField = z.string().trim().min(1);
const composeProjectNameField = z.string().trim().min(1);
const environmentConfigSchema = z
  .object({
    label: z.string().min(2),
    runtimeKind: runtimeKindField.optional(),
    dockerImage: z.string().min(3).optional(),
    composeYaml: composeYamlField.optional(),
    composeProjectName: composeProjectNameField.optional(),
    appPort: z.number().int().min(1).max(65535).optional(),
    publishHostPorts: z.boolean().optional(),
    envVars: envVarsField.optional(),
  })
  .superRefine((env, ctx) => {
    const runtimeKind = env.runtimeKind ?? 'docker';
    if (runtimeKind === 'docker') {
      if (!env.dockerImage || env.dockerImage.trim().length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'dockerImage is required when runtimeKind is docker',
          path: ['dockerImage'],
        });
      }
      return;
    }

    if (!env.composeYaml) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'composeYaml is required when runtimeKind is docker-compose',
        path: ['composeYaml'],
      });
    }
    if (env.composeYaml) {
      try {
        const { services, routableServices, ambiguousServices } = extractComposePublishedServices(env.composeYaml);
        if (!services || typeof services !== 'object' || Array.isArray(services)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'docker-compose.yaml must define a top-level services map',
            path: ['composeYaml'],
          });
        } else if (routableServices.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'docker-compose.yaml must contain at least one service with exactly one exposed port',
            path: ['composeYaml'],
          });
        } else if (ambiguousServices.length > 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Some compose services expose multiple candidate ports: ${ambiguousServices.join('; ')}`,
            path: ['composeYaml'],
          });
        }
      } catch (error) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `docker-compose.yaml is invalid: ${error instanceof Error ? error.message : 'parse failed'}`,
          path: ['composeYaml'],
        });
      }
    }
  });
const hostnameField = z.string().transform((value, ctx) => {
  try { const hostname = normalizeHostname(value); hostnameFamily(hostname); return hostname; }
  catch (error) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message }); return z.NEVER; }
});

export const createServiceSchema = registry.register(
  'CreateServiceRequest',
  z
    .object({
      name: z.string().trim().min(2).max(120),
      hostname: hostnameField,
      description: z.string().optional(),
      repositoryUrl: z.string().url().optional(),
      healthCheckMode: healthCheckModeField.optional(),
      healthEndpoint: healthEndpointField.optional(),
      registryHost: registryField.optional(),
      registryUsername: registryField.optional(),
      registryPassword: registryField.optional(),
      environments: z
        .array(environmentConfigSchema)
        .superRefine((envs, ctx) => {
          const labels = envs.map((env) => env.label.toLowerCase());
          if (!labels.includes('slot-a') || !labels.includes('slot-b')) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Services must define both 'slot-a' and 'slot-b' environments",
            });
          }
        }),
    })
    .superRefine((value, ctx) => {
      const hasUsername = typeof value.registryUsername === 'string' && value.registryUsername.trim().length > 0;
      const hasPassword = typeof value.registryPassword === 'string' && value.registryPassword.trim().length > 0;
      if (hasUsername !== hasPassword) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Registry username and password must both be provided',
          path: ['registryUsername'],
        });
      }
      if (value.healthCheckMode === 'endpoint' && !value.healthEndpoint?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'healthEndpoint is required when healthCheckMode is endpoint',
          path: ['healthEndpoint'],
        });
      }
    })
    .openapi({
      description: 'Payload for registering a new service with slot-a/slot-b environments.',
      example: {
        name: 'billing-api',
        hostname: 'api.billing.example.com',
        description: 'Handles invoices',
        healthCheckMode: 'container',
        environments: [
          {
            label: 'slot-a',
            runtimeKind: 'docker',
            dockerImage: 'switchyard-sample:latest',
            appPort: 4000,
          },
          {
            label: 'slot-b',
            runtimeKind: 'docker',
            dockerImage: 'switchyard-sample:latest',
            appPort: 4000,
          },
        ],
      },
    }),
);

export const updateServiceSchema = registry.register(
  'UpdateServiceRequest',
  z
    .object({
      hostname: hostnameField.optional(),
      autoFailover: z.boolean().optional(),
      description: z.string().optional(),
      repositoryUrl: z.string().url().optional(),
      healthCheckMode: healthCheckModeField.optional(),
      healthEndpoint: healthEndpointField.optional(),
      registryHost: z.string().trim().optional(),
      registryUsername: z.string().trim().optional(),
      registryPassword: z.string().trim().optional(),
      environments: z.array(z.object({
        label: z.string(),
        appPort: z.number().int().min(1).max(65535).optional(),
        publishHostPorts: z.boolean().optional(),
        envVars: envVarsField.optional(),
        removeEnvVars: z.array(z.string()).optional(),
      })).optional(),
    })
    .superRefine((value, ctx) => {
      if (value.healthCheckMode === 'endpoint' && !value.healthEndpoint?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'healthEndpoint is required when healthCheckMode is endpoint',
          path: ['healthEndpoint'],
        });
      }
    })
    .openapi({
      description: 'Partial update for existing service metadata or environment configuration.',
      example: {
        description: 'Updated summary',
        environments: [{ label: 'slot-a', appPort: 4100 }],
      },
    }),
);

export const deploySchema = registry.register(
  'DeploymentRequest',
  z
    .object({
      environmentLabel: z.string(),
      bothSlots: z.boolean().optional(),
      version: z.string().trim().max(120).optional(),
      dockerImage: z.string().trim().min(3).optional(),
      composeYaml: composeYamlField.optional(),
      appPort: z.number().int().min(1).max(65535).optional(),
    })
    .openapi({
      description: 'Starts a deployment on a specific environment.',
      example: { environmentLabel: 'slot-a', version: '2.1.0', dockerImage: 'ghcr.io/acme/api:2.1.0' },
    }),
);

export const switchSchema = registry.register(
  'SwitchRequest',
  z
    .object({
      toLabel: z.string(),
      reason: z.string().optional(),
      allowUnverified: z.boolean().optional(),
    })
    .openapi({
      description: 'Switches active traffic to a specific environment.',
      example: { toLabel: 'slot-b', reason: 'post-validation cutover' },
    }),
);

export const loginSchema = registry.register(
  'LoginRequest',
  z
    .object({
      email: z.string().email(),
      password: z.string().min(8),
    })
    .openapi({
      description: 'Credentials for JWT-based sign-in.',
      example: { email: 'admin@switchyard.dev', password: 'Switchyard!123' },
    }),
);

export const setupInitializationSchema = registry.register(
  'SetupInitializationRequest',
  z
    .object({
      name: z.string().trim().min(2),
      email: z.string().trim().email(),
      password: z.string().min(8),
    })
    .openapi({
      description: 'Initial one-time admin account creation payload.',
      example: {
        name: 'Switchyard Admin',
        email: 'admin@switchyard.dev',
        password: 'Switchyard!123',
      },
    }),
);

export const stopEnvironmentSchema = registry.register(
  'StopEnvironmentRequest',
  z
    .object({
      confirmProductionStop: z.boolean().optional(),
    })
    .openapi({
      description:
        'Stopping the production slot requires explicit confirmation of the traffic interruption.',
    }),
);
