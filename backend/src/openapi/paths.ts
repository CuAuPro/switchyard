import { z } from 'zod';

import { registry } from './registry.js';
import { ServiceSchema, ServicesResponseSchema, SystemStatsSchema } from './schemas.js';
import {
  createServiceSchema,
  deploySchema,
  loginSchema,
  setupInitializationSchema,
  switchSchema,
  stopEnvironmentSchema,
  updateServiceSchema,
} from '../utils/validators.js';

const LoginResponseSchema = registry.register(
  'LoginResponse',
  z.object({
    token: z.string().openapi({ example: 'eyJhbGciOiJI...' }),
    role: z.enum(['viewer', 'operator', 'admin']),
    name: z.string(),
  }),
);

const CurrentUserResponseSchema = registry.register(
  'CurrentUserResponse',
  z.object({
    id: z.string().openapi({ example: 'user_123' }),
    email: z.string().email(),
    name: z.string(),
    role: z.enum(['viewer', 'operator', 'admin']),
  }),
);

const SetupStatusResponseSchema = registry.register(
  'SetupStatusResponse',
  z.object({
    initialized: z.boolean().openapi({ example: true }),
  }),
);
const ServiceIdParamSchema = registry.register(
  'ServiceIdParam',
  z.object({
    serviceId: z.string().openapi({ example: 'svc_123' }),
  }),
);

const EnvironmentLabelParamSchema = registry.register(
  'EnvironmentLabelParam',
  z.object({
    serviceId: z.string().openapi({ example: 'svc_123' }),
    label: z.string().openapi({ example: 'slot-a' }),
  }),
);

const SuccessResponseSchema = registry.register(
  'SuccessResponse',
  z.object({
    success: z.boolean().openapi({ example: true }),
  }),
);

registry.registerPath({
  method: 'post',
  path: '/api/auth/login',
  tags: ['Auth'],
  request: {
    body: {
      content: {
        'application/json': {
          schema: loginSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Authentication success',
      content: {
        'application/json': {
          schema: LoginResponseSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/setup/status',
  tags: ['Setup'],
  responses: {
    200: {
      description: 'Whether Switchyard has been initialized with its first user',
      content: {
        'application/json': {
          schema: SetupStatusResponseSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/setup/initialize',
  tags: ['Setup'],
  request: {
    body: {
      content: {
        'application/json': {
          schema: setupInitializationSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Initial admin account created and authenticated',
      content: {
        'application/json': {
          schema: LoginResponseSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/services',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description: 'List of registered services',
      content: {
        'application/json': {
          schema: ServicesResponseSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/system/stats',
  tags: ['System'],
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description: 'Host and docker runtime statistics',
      content: {
        'application/json': {
          schema: SystemStatsSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/services',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: createServiceSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Created service',
      content: {
        'application/json': {
          schema: ServiceSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/auth/me',
  tags: ['Auth'],
  security: [{ bearerAuth: [] }],
  responses: {
    200: {
      description: 'Current authenticated user',
      content: {
        'application/json': {
          schema: CurrentUserResponseSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/services/{serviceId}',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  request: {
    params: ServiceIdParamSchema,
    body: {
      content: {
        'application/json': {
          schema: updateServiceSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated service metadata',
      content: {
        'application/json': {
          schema: ServiceSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/services/{serviceId}/deployments',
  tags: ['Deployments'],
  security: [{ bearerAuth: [] }],
  request: {
    params: ServiceIdParamSchema,
    body: {
      content: {
        'application/json': {
          schema: deploySchema,
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Deployment accepted',
      content: { 'application/json': { schema: z.object({ id: z.string() }) } },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/services/{serviceId}/switch',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  request: {
    params: ServiceIdParamSchema,
    body: {
      content: {
        'application/json': {
          schema: switchSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated service after switch',
      content: {
        'application/json': {
          schema: ServiceSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/services/{serviceId}/environments/{label}/start',
  tags: ['Environments'],
  security: [{ bearerAuth: [] }],
  request: {
    params: EnvironmentLabelParamSchema,
  },
  responses: {
    200: {
      description: 'Service after starting the environment',
      content: {
        'application/json': {
          schema: ServiceSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/services/{serviceId}/environments/{label}/stop',
  tags: ['Environments'],
  security: [{ bearerAuth: [] }],
  request: {
    params: EnvironmentLabelParamSchema,
    body: {
      required: false,
      content: { 'application/json': { schema: stopEnvironmentSchema } },
    },
  },
  responses: {
    200: {
      description: 'Service after stopping the environment',
      content: {
        'application/json': {
          schema: ServiceSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/services/{serviceId}/environments/{label}/logs',
  tags: ['Environments'],
  security: [{ bearerAuth: [] }],
  request: {
    params: EnvironmentLabelParamSchema,
    query: z.object({
      tail: z.coerce.number().int().optional().openapi({ enum: [100, 500, 1000], default: 100 }),
      follow: z.coerce.boolean().optional().openapi({ default: true }),
    }),
  },
  responses: {
    200: {
      description: 'Newline-delimited JSON stream of container log records',
      content: {
        'application/x-ndjson': {
          schema: z.string(),
        },
      },
    },
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/services/{serviceId}/environments/{label}',
  tags: ['Environments'],
  security: [{ bearerAuth: [] }],
  request: {
    params: EnvironmentLabelParamSchema,
  },
  responses: {
    200: {
      description: 'Service after removing the stopped environment container',
      content: {
        'application/json': {
          schema: ServiceSchema,
        },
      },
    },
  },
});

registry.registerPath({
  method: 'delete',
  path: '/api/services/{serviceId}',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  request: {
    params: ServiceIdParamSchema,
  },
  responses: {
    200: {
      description: 'Service deleted',
      content: {
        'application/json': {
          schema: SuccessResponseSchema,
        },
      },
    },
  },
});


registry.registerPath({
  method: 'post',
  path: '/api/services/preflight',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  request: { body: { content: { 'application/json': { schema: createServiceSchema } } } },
  responses: { 200: {
    description: 'Validated app and planned public routes',
    content: { 'application/json': { schema: z.object({
      name: z.string(), routes: z.array(z.object({ live: z.string().url(), preview: z.string().url() })),
    }) } },
  } },
});

registry.registerPath({
  method: 'get',
  path: '/api/services/{serviceId}',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  request: { params: ServiceIdParamSchema },
  responses: { 200: { description: 'App details', content: { 'application/json': { schema: ServiceSchema } } } },
});

registry.registerPath({
  method: 'post',
  path: '/api/services/{serviceId}/deployments/retry',
  tags: ['Deployments'],
  security: [{ bearerAuth: [] }],
  request: { params: ServiceIdParamSchema },
  responses: { 202: { description: 'Retry accepted', content: { 'application/json': { schema: z.object({ id: z.string() }) } } } },
});

for (const method of ['get', 'post'] as const) {
  registry.registerPath({
    method,
    path: method === 'get' ? '/api/system/routing' : '/api/system/routing/reconcile',
    tags: ['System'],
    security: [{ bearerAuth: [] }],
    responses: { 200: { description: 'Routing status', content: { 'application/json': {
      schema: z.object({ status: z.enum(['checking', 'ready', 'unavailable', 'uncertain']) }),
    } } } },
  });
}

const ResourceValuesSchema = z.object({
  cpuPercent: z.number().nullable(),
  memoryBytes: z.number().nullable(),
  memoryLimitBytes: z.number().nullable(),
  networkRxBytesPerSecond: z.number().nullable(),
  networkTxBytesPerSecond: z.number().nullable(),
  diskReadBytesPerSecond: z.number().nullable(),
  diskWriteBytesPerSecond: z.number().nullable(),
});

registry.registerPath({
  method: 'get',
  path: '/api/services/{serviceId}/resources',
  tags: ['Services'],
  security: [{ bearerAuth: [] }],
  request: { params: ServiceIdParamSchema },
  responses: { 200: {
    description: 'Slot resource totals and per-container samples with 30 minutes of shared SQLite history. A backend collector samples every 10 seconds independently of browser sessions. Rates are null until two samples are available.',
    content: { 'application/json': { schema: z.object({
      timestamp: z.string(),
      history: z.array(z.object({
        timestamp: z.string(),
        slots: z.array(ResourceValuesSchema.extend({ environmentId: z.string() })),
      })),
      slots: z.array(ResourceValuesSchema.extend({
        environmentId: z.string(), label: z.string(),
        containers: z.array(ResourceValuesSchema.extend({
          id: z.string(), name: z.string(), service: z.string(), state: z.string(),
        })),
      })),
    }) } },
  } },
});

registry.registerPath({
  method: 'get',
  path: '/api/services/{serviceId}/environments/{label}/release-source',
  tags: ['Environments'],
  security: [{ bearerAuth: [] }],
  request: { params: EnvironmentLabelParamSchema },
  responses: {
    200: {
      description: 'Current slot release source for deployment editing; admin/operator only. Not cached.',
      content: { 'application/json': { schema: z.object({
        composeYaml: z.string().nullable(),
        dockerImage: z.string().nullable(),
        appPort: z.number().nullable(),
      }) } },
    },
  },
});
