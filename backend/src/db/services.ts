import { randomUUID } from 'node:crypto';
import { getDatabase } from './database.js';
import type {
  ActivityEvent,
  Deployment,
  JsonValue,
  Service,
  ServiceEnvironment,
  ServiceWithEnvironments,
  ServiceWithRelations,
} from './models.js';

type EnvironmentRow = Omit<ServiceEnvironment, 'isActive' | 'metadata'> & {
  isActive: number;
  metadata: string | null;
};
type DeploymentRow = Omit<Deployment, 'metadata'> & { metadata: string | null };
type ActivityRow = Omit<ActivityEvent, 'metadata'> & { metadata: string | null; environmentLabel: string | null };

type NewService = Pick<Service, 'name' | 'hostname' | 'healthCheckMode'> &
  Partial<Pick<Service, 'displayName' | 'description' | 'repositoryUrl' | 'healthEndpoint' | 'registryHost' | 'registryUsername' | 'registryPassword'>>;
type NewEnvironment = Pick<ServiceEnvironment, 'label' | 'targetUrl' | 'dockerImage' | 'isActive' | 'metadata'>;
export type ServiceChanges = Partial<Omit<NewService, 'name'> & Pick<Service, 'autoFailover'>>;
export type EnvironmentChanges = Partial<Pick<ServiceEnvironment, 'metadata' | 'targetUrl' | 'dockerImage' | 'revision' | 'releaseId'>>;

const decodeMetadata = (metadata: string | null): JsonValue => metadata === null ? null : JSON.parse(metadata);
const encodeMetadata = (metadata: JsonValue | undefined) => metadata == null ? null : JSON.stringify(metadata);
const fromEnvironmentRow = (row: EnvironmentRow): ServiceEnvironment => ({
  ...row,
  isActive: row.isActive === 1,
  metadata: decodeMetadata(row.metadata),
});

function withEnvironments(service: Service): ServiceWithEnvironments {
  const environments = getDatabase().prepare<[string], EnvironmentRow>(
    'SELECT * FROM "ServiceEnvironment" WHERE serviceId = ? ORDER BY label',
  ).all(service.id).map(fromEnvironmentRow);
  return { ...service, environments };
}

function withHistory(service: ServiceWithEnvironments): ServiceWithRelations {
  const db = getDatabase();
  const deployments = db.prepare<[string], DeploymentRow>(
    'SELECT * FROM "Deployment" WHERE serviceId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 10',
  ).all(service.id);
  const activities = db.prepare<[string], ActivityRow>(`
    SELECT activity.*, environment.label AS environmentLabel
    FROM "ActivityEvent" AS activity
    LEFT JOIN "ServiceEnvironment" AS environment ON environment.id = activity.environmentId
    WHERE activity.serviceId = ?
    ORDER BY activity.createdAt DESC, activity.rowid DESC LIMIT 25
  `).all(service.id);
  return {
    ...service,
    deployments: deployments.map((row) => ({ ...row, metadata: decodeMetadata(row.metadata) })),
    activities: activities.map(({ environmentLabel, ...row }) => ({
      ...row,
      metadata: decodeMetadata(row.metadata),
      environment: row.environmentId && environmentLabel ? { id: row.environmentId, label: environmentLabel } : null,
    })),
  };
}

export function findService(id: string) {
  const service = getDatabase().prepare<[string], Service>('SELECT * FROM "Service" WHERE id = ?').get(id);
  return service && withEnvironments(service);
}

export function findServiceWithHistory(id: string) {
  const service = findService(id);
  return service && withHistory(service);
}

export function listServicesWithEnvironments() {
  return getDatabase().prepare<[], Service>('SELECT * FROM "Service" ORDER BY createdAt, rowid')
    .all().map(withEnvironments);
}

export function listServicesWithHistory() {
  return listServicesWithEnvironments().map(withHistory);
}

export function serviceNameExists(name: string) {
  return Boolean(getDatabase().prepare('SELECT 1 FROM "Service" WHERE name = ?').get(name));
}

export function listEnvironmentMetadata() {
  return getDatabase().prepare<[], Pick<EnvironmentRow, 'id' | 'metadata'>>(
    'SELECT id, metadata FROM "ServiceEnvironment"',
  ).all().map((row) => ({ ...row, metadata: decodeMetadata(row.metadata) }));
}

export function createService(input: NewService, environments: NewEnvironment[]) {
  const db = getDatabase();
  return db.transaction(() => {
    if (serviceNameExists(input.name)) return undefined;
    const id = randomUUID();
    const slots = environments.map((environment) => ({ ...environment, id: randomUUID() }));
    db.prepare(`
      INSERT INTO "Service" (
        id, name, hostname, displayName, description, repositoryUrl, healthCheckMode, healthEndpoint,
        registryHost, registryUsername, registryPassword, activeTrafficId, updatedAt
      ) VALUES (
        @id, @name, @hostname, @displayName, @description, @repositoryUrl, @healthCheckMode, @healthEndpoint,
        @registryHost, @registryUsername, @registryPassword, @activeTrafficId, @updatedAt
      )
    `).run({
      id,
      name: input.name,
      hostname: input.hostname,
      displayName: input.displayName ?? input.name,
      description: input.description ?? null,
      repositoryUrl: input.repositoryUrl ?? null,
      healthCheckMode: input.healthCheckMode,
      healthEndpoint: input.healthEndpoint ?? null,
      registryHost: input.registryHost ?? null,
      registryUsername: input.registryUsername ?? null,
      registryPassword: input.registryPassword ?? null,
      activeTrafficId: slots.find((slot) => slot.isActive)?.id ?? null,
      updatedAt: new Date().toISOString(),
    });
    const insertSlot = db.prepare(`
      INSERT INTO "ServiceEnvironment" (id, serviceId, label, targetUrl, dockerImage, isActive, metadata)
      VALUES (@id, @serviceId, @label, @targetUrl, @dockerImage, @isActive, @metadata)
    `);
    for (const slot of slots) {
      insertSlot.run({ ...slot, serviceId: id, isActive: Number(slot.isActive), metadata: encodeMetadata(slot.metadata) });
    }
    return findService(id);
  }).immediate();
}

export function updateEnvironment(id: string, changes: EnvironmentChanges) {
  getDatabase().prepare(`
    UPDATE "ServiceEnvironment"
    SET metadata = CASE WHEN @hasMetadata THEN @metadata ELSE metadata END,
        targetUrl = coalesce(@targetUrl, targetUrl),
        dockerImage = CASE WHEN @hasImage THEN @dockerImage ELSE dockerImage END,
        revision = coalesce(@revision, revision),
        releaseId = coalesce(@releaseId, releaseId)
    WHERE id = @id
  `).run({ id, hasMetadata: Number(changes.metadata !== undefined),
    metadata: encodeMetadata(changes.metadata), targetUrl: changes.targetUrl ?? null,
    hasImage: Number(changes.dockerImage !== undefined), dockerImage: changes.dockerImage ?? null,
    revision: changes.revision ?? null, releaseId: changes.releaseId ?? null });
}

export function writeObservedContainerState(id: string, releaseId: string | null, state: 'running' | 'stopped' | 'missing') {
  getDatabase().prepare(`
    UPDATE "ServiceEnvironment"
    SET metadata = json_set(coalesce(metadata, '{}'), '$.containerState', ?)
    WHERE id = ? AND releaseId IS ?
      AND NOT EXISTS (SELECT 1 FROM "Operation" WHERE serviceId = "ServiceEnvironment".serviceId AND status = 'pending')
  `).run(state, id, releaseId);
}

export function updateServiceConfiguration(
  id: string,
  changes: ServiceChanges,
  environments: { id: string; changes: EnvironmentChanges }[],
) {
  const db = getDatabase();
  db.transaction(() => {
    const columns = [
      'hostname', 'description', 'repositoryUrl', 'healthEndpoint', 'healthCheckMode',
      'registryHost', 'registryUsername', 'registryPassword', 'autoFailover',
    ] as const;
    const updatedColumns = columns.filter((column) => changes[column] !== undefined);
    if (updatedColumns.length > 0) {
      const updates = updatedColumns.map((column) => `"${column}" = ?`).join(', ');
      db.prepare(`UPDATE "Service" SET ${updates}, updatedAt = ? WHERE id = ?`)
        .run(...updatedColumns.map((column) => changes[column]), new Date().toISOString(), id);
    }
    for (const environment of environments) updateEnvironment(environment.id, environment.changes);
  }).immediate();
}

export function setActiveEnvironment(serviceId: string, environment: ServiceEnvironment, switchEvent: {
  fromLabel?: string;
  fromReleaseId?: string | null;
  reason?: string;
  initiatedBy: string;
}) {
  const db = getDatabase();
  db.prepare('UPDATE "ServiceEnvironment" SET isActive = 0 WHERE serviceId = ? AND isActive = 1').run(serviceId);
  db.prepare('UPDATE "ServiceEnvironment" SET isActive = 1 WHERE id = ?').run(environment.id);
  db.prepare('UPDATE "Service" SET activeTrafficId = ?, updatedAt = ? WHERE id = ?')
    .run(environment.id, new Date().toISOString(), serviceId);
  db.prepare(`
    INSERT INTO "SwitchEvent" (id, serviceId, fromLabel, fromReleaseId, toLabel, reason, initiatedBy)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(randomUUID(), serviceId, switchEvent.fromLabel ?? null, switchEvent.fromReleaseId ?? null, environment.label,
    switchEvent.reason ?? null, switchEvent.initiatedBy);
}

export function updateEnvironmentHealth(id: string, status: ServiceEnvironment['status'], latencyMs?: number, observedRelease?: string | null) {
  const row = getDatabase().prepare<[{ status: string; latency: number | null; checked: string; id: string;
    runtimeObserver: number; releaseId: string | null }], EnvironmentRow>(`
    UPDATE "ServiceEnvironment" SET status = @status, lastLatencyMs = @latency, lastCheckAt = @checked
    WHERE id = @id AND (@runtimeObserver = 0 OR (releaseId IS @releaseId AND NOT EXISTS (
      SELECT 1 FROM "Operation" WHERE serviceId = "ServiceEnvironment".serviceId AND status = 'pending'
    ))) RETURNING *
  `).get({ status, latency: latencyMs ?? null, checked: new Date().toISOString(), id,
    runtimeObserver: Number(observedRelease !== undefined), releaseId: observedRelease ?? null });
  return row && fromEnvironmentRow(row);
}

export function deleteServiceRecord(id: string) {
  getDatabase().prepare('DELETE FROM "Service" WHERE id = ?').run(id);
}
