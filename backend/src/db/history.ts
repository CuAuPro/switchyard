import { randomUUID } from 'node:crypto';
import { getDatabase } from './database.js';
import type { ActivityEvent, Deployment } from './models.js';

export function addDeployment(deployment: Pick<Deployment,
  'serviceId' | 'environmentId' | 'version' | 'status' | 'dockerImage' | 'metadata' | 'initiatedById'
>) {
  const id = randomUUID();
  getDatabase().prepare(`
    INSERT INTO "Deployment" (id, serviceId, environmentId, version, status, dockerImage, metadata, initiatedById)
    VALUES (@id, @serviceId, @environmentId, @version, @status, @dockerImage, @metadata, @initiatedById)
  `).run({
    ...deployment,
    id,
    metadata: deployment.metadata === null ? null : JSON.stringify(deployment.metadata),
  });
  return id;
}

export function finishDeployment(id: string, status: 'healthy' | 'unverified' | 'failing', metadata: Deployment['metadata']) {
  getDatabase().prepare('UPDATE "Deployment" SET status = ?, metadata = ?, completedAt = ? WHERE id = ?')
    .run(status, JSON.stringify(metadata), new Date().toISOString(), id);
}

export function addActivity(activity: Pick<ActivityEvent,
  'serviceId' | 'environmentId' | 'actorId' | 'actorRole' | 'type' | 'message'
> & { metadata?: Record<string, unknown> }) {
  getDatabase().prepare(`
    INSERT INTO "ActivityEvent" (id, serviceId, environmentId, actorId, actorRole, type, message, metadata)
    VALUES (@id, @serviceId, @environmentId, @actorId, @actorRole, @type, @message, @metadata)
  `).run({
    ...activity,
    id: randomUUID(),
    metadata: activity.metadata ? JSON.stringify(activity.metadata) : null,
  });
}
