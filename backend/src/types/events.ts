import type { ServiceEnvironment } from '../db/models.js';

export type DeploymentEvent =
  | {
      type: 'deployment.created';
      payload: { serviceId: string; environmentId: string | null; version: string; dockerImage?: string };
    }
  | {
      type: 'service.switched';
      payload: { serviceId: string; fromLabel?: string; toLabel: string; reason?: string };
    }
  | {
      type: 'environment.health';
      payload: {
        serviceId: string;
        environmentId: string;
        status: ServiceEnvironment['status'];
        latencyMs?: number | null;
      };
    }
  | {
      type: 'service.updated';
      payload: { id: string };
    }
  | {
      type: 'service.deleted';
      payload: { serviceId: string };
    };
