import { getDatabase } from './database.js';
import type { SlotMetrics } from '../services/resourceMetrics.js';

export const resourceHistoryWindowMs = 30 * 60 * 1000;

export function saveResourceSample(serviceId: string, timestamp: string, slots: SlotMetrics[]) {
  // An app can be deleted while Docker is being queried.
  getDatabase().prepare(`
    INSERT OR REPLACE INTO "ResourceSample" (serviceId, sampledAt, slots)
    SELECT id, ?, ? FROM "Service" WHERE id = ?
  `).run(Date.parse(timestamp), JSON.stringify(slots), serviceId);
}

export function readResourceSamples(serviceId: string) {
  return getDatabase().prepare<[string, number], { sampledAt: number; slots: string }>(`
    SELECT sampledAt, slots FROM "ResourceSample"
    WHERE serviceId = ? AND sampledAt > ? ORDER BY sampledAt
  `).all(serviceId, Date.now() - resourceHistoryWindowMs).map((row) => ({
    timestamp: new Date(row.sampledAt).toISOString(),
    slots: JSON.parse(row.slots) as SlotMetrics[],
  }));
}

export function pruneResourceSamples() {
  getDatabase().prepare('DELETE FROM "ResourceSample" WHERE sampledAt <= ?')
    .run(Date.now() - resourceHistoryWindowMs);
}
