import { randomUUID } from 'node:crypto';
import { HttpError } from '../middleware/errorHandler.js';
import { eventBus } from '../utils/eventBus.js';
import { getDatabase } from './database.js';

type Status = 'pending' | 'succeeded' | 'failed' | 'interrupted';
type Kind = 'configure' | 'deploy' | 'promote' | 'start' | 'stop' | 'remove' | 'delete';

export interface Operation {
  id: string;
  serviceId: string;
  kind: Kind;
  slot: string | null;
  status: Status;
  step: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export function listOperations(serviceId: string) {
  return getDatabase().prepare<[string], Operation>(
    'SELECT * FROM "Operation" WHERE serviceId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 25',
  ).all(serviceId);
}

export function hasPendingOperation(serviceId: string) {
  return Boolean(getDatabase().prepare('SELECT 1 FROM "Operation" WHERE serviceId = ? AND status = ?').get(serviceId, 'pending'));
}

export function interruptPendingOperations() {
  getDatabase().prepare(`UPDATE "Operation" SET status = 'interrupted', error = 'Switchyard restarted during this operation.',
    updatedAt = ? WHERE status = 'pending'`).run(new Date().toISOString());
  getDatabase().prepare(`UPDATE "Deployment" SET status = 'failing', completedAt = ? WHERE status = 'deploying'`).run(new Date().toISOString());
}

export function beginOperation(serviceId: string, kind: Kind, slot: string | null, step: string) {
  const db = getDatabase();
  const id = randomUUID();
  const now = new Date().toISOString();
  db.transaction(() => {
    if (hasPendingOperation(serviceId)) throw new HttpError(409, 'Wait for the current operation to finish.');
    db.prepare(`INSERT INTO "Operation" (id, serviceId, kind, slot, status, step, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`).run(id, serviceId, kind, slot, step, now, now);
  }).immediate();

  const update = (nextStep: string, status: Status = 'pending', error: string | null = null) => {
    step = nextStep;
    db.prepare('UPDATE "Operation" SET status = ?, step = ?, error = ?, updatedAt = ? WHERE id = ?')
      .run(status, step, error, new Date().toISOString(), id);
    eventBus.emitEvent({ type: 'service.updated', payload: { id: serviceId } });
  };
  eventBus.emitEvent({ type: 'service.updated', payload: { id: serviceId } });
  return {
    step: (label: string) => update(label),
    succeed: () => update('Completed', 'succeeded'),
    fail: (message: string) => update(step, 'failed', message),
  };
}
