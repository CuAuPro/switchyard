import { z } from 'zod';
import YAML from 'yaml';

import { registry } from '../openapi/registry.js';

const normalizeServiceName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

const extractComposeServicePorts = (composeYaml: string, composeService?: string) => {
  const parsed = YAML.parse(composeYaml);
  const services =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>).services
      : undefined;
  if (!services || typeof services !== 'object' || Array.isArray(services)) {
    return { services: undefined, ports: [] as number[] };
  }

  const serviceConfig =
    composeService && composeService in (services as Record<string, unknown>)
      ? (services as Record<string, unknown>)[composeService]
      : undefined;
  if (!serviceConfig || typeof serviceConfig !== 'object' || Array.isArray(serviceConfig)) {
    return { services, ports: [] as number[] };
  }

  const detectedPorts = new Set<number>();
  const record = serviceConfig as Record<string, unknown>;
  const ports = Array.isArray(record.ports) ? record.ports : [];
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

  const expose = Array.isArray(record.expose) ? record.expose : [];
  for (const entry of expose) {
    if (typeof entry === 'number' && Number.isInteger(entry) && entry > 0) {
      detectedPorts.add(entry);
    }
    if (typeof entry === 'string' && /^\d+$/.test(entry.trim())) {
      detectedPorts.add(Number(entry.trim()));
    }
  }

  return { services, ports: [...detectedPorts].sort((a, b) => a - b) };
};

const healthEndpointField = z
  .string()
  .min(1)
  .refine(
    (value) => {
      const trimmed = value.trim();
      if (trimmed.length === 0) return false;
      if (/^https?:\/\//i.test(trimmed)) return true;
      return !/\s/.test(trimmed);
    },
    { message: 'Health endpoint must be an http(s) URL or a relative path without spaces' },
  );

const envVarsField = z.record(z.string(), z.string());
const registryField = z.string().trim().min(1);
const runtimeKindField = z.enum(['docker', 'docker-compose']);
const composeYamlField = z.string().trim().min(1);
const composeServiceField = z.string().trim().min(1);
const composeProjectNameField = z.string().trim().min(1);
const environmentConfigSchema = z
  .object({
    label: z.string().min(2),
    runtimeKind: runtimeKindField.optional(),
    dockerImage: z.string().min(3).optional(),
    composeYaml: composeYamlField.optional(),
    composeService: composeServiceField.optional(),
    composeProjectName: composeProjectNameField.optional(),
    appPort: z.number().int().min(1).max(65535).optional(),
    weightPercent: z.number().min(0).max(100).optional(),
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
    if (!env.composeService) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'composeService is required when runtimeKind is docker-compose',
        path: ['composeService'],
      });
    }
    if (env.composeYaml) {
      try {
        const { services, ports } = extractComposeServicePorts(env.composeYaml, env.composeService);
        if (!services || typeof services !== 'object' || Array.isArray(services)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'docker-compose.yaml must define a top-level services map',
            path: ['composeYaml'],
          });
        } else if (env.composeService && !(env.composeService in (services as Record<string, unknown>))) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `composeService '${env.composeService}' was not found in docker-compose.yaml`,
            path: ['composeService'],
          });
        } else if (!env.appPort && ports.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'appPort is required when it cannot be inferred from docker-compose.yaml',
            path: ['appPort'],
          });
        } else if (!env.appPort && ports.length > 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Multiple ingress ports detected (${ports.join(', ')}). Set appPort explicitly.`,
            path: ['appPort'],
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
export const createServiceSchema = registry.register(
  'CreateServiceRequest',
  z
    .object({
      name: z.string().transform(normalizeServiceName).pipe(z.string().min(2)),
      description: z.string().optional(),
      repositoryUrl: z.string().url().optional(),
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
    })
    .openapi({
      description: 'Payload for registering a new service with slot-a/slot-b environments.',
      example: {
        name: 'billing-api',
        description: 'Handles invoices',
        environments: [
          {
            label: 'slot-a',
            runtimeKind: 'docker',
            dockerImage: 'switchyard-sample:latest',
            appPort: 4000,
            weightPercent: 0,
          },
          {
            label: 'slot-b',
            runtimeKind: 'docker',
            dockerImage: 'switchyard-sample:latest',
            appPort: 4000,
            weightPercent: 100,
          },
        ],
      },
    }),
);

export const updateServiceSchema = registry.register(
  'UpdateServiceRequest',
  z
    .object({
      description: z.string().optional(),
      repositoryUrl: z.string().url().optional(),
      healthEndpoint: healthEndpointField.optional(),
      registryHost: z.string().trim().optional(),
      registryUsername: z.string().trim().optional(),
      registryPassword: registryField.optional(),
      environments: z.array(environmentConfigSchema).optional(),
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
      version: z.string(),
      dockerImage: z.string().min(3),
      metadata: z.record(z.string(), z.any()).optional(),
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
