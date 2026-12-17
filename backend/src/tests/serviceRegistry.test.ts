import { setTimeout as delay } from 'node:timers/promises';
import { closeDatabase, initializeDatabase } from '../db/database.js';
import { createFirstAdmin } from '../db/users.js';
import { applyTrafficChange } from '../lib/caddyfile.js';
import { ensureDockerContainer, ensureDockerComposeProject, resolveReleaseImage } from '../lib/docker.js';
import { HttpError } from '../middleware/errorHandler.js';
import {
  deployVersion, getServiceDetails, previewService, recordHealth, registerService, retryDeployment,
  stopEnvironment, switchEnvironment, updateServiceConfig,
} from '../services/serviceRegistry.js';

const workload = {
  name: 'orders',
  registryUsername: 'registry-user',
  registryPassword: 'registry-secret',
  environments: ['slot-a', 'slot-b'].map((label) => ({
    label, dockerImage: 'ghcr.io/app:initial', envVars: { APP_TOKEN: 'app-secret' },
  })),
};

async function waitForOperation(id: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const app = await getServiceDetails(id);
    if (app.operations[0]?.status !== 'pending') return app;
    await delay(10);
  }
  throw new Error('Operation did not finish.');
}

describe('release workflow', () => {
  beforeEach(() => initializeDatabase(':memory:'));
  afterEach(closeDatabase);

  it('rejects unauthorized users when registering and reserves routing prefixes', async () => {
    await expect(registerService(workload, { id: 'viewer', role: 'viewer' })).rejects.toBeInstanceOf(HttpError);
    expect(() => previewService({ ...workload, name: 'staging-orders' })).toThrow('reserved');
  });

  it('starts both slots and confirms Slot A as production on the first deployment', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const app = await registerService(workload, actor);
    await deployVersion({
      serviceId: app.id, environmentLabel: 'slot-a',
      dockerImage: 'ghcr.io/app:v1', bothSlots: true,
    }, actor);
    const started = await waitForOperation(app.id);
    expect(started.operations[0]).toMatchObject({ status: 'succeeded', slot: null });
    expect(started.environments).toEqual([
      expect.objectContaining({ label: 'slot-a', revision: 'ghcr.io/app:v1', containerState: 'running', images: [{ name: '', image: 'ghcr.io/app:v1' }] }),
      expect.objectContaining({ label: 'slot-b', revision: 'ghcr.io/app:v1', containerState: 'running', images: [{ name: '', image: 'ghcr.io/app:v1' }] }),
    ]);
    expect(started.activeTrafficId).toBe(started.environments[0].id);
    expect(started.environments.map((slot) => slot.isActive)).toEqual([true, false]);
    expect(started.deployments).toHaveLength(2);
  });

  it('deploys an image, waits for Caddy, promotes it, and preserves live traffic on rejection', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const draft = await registerService(workload, actor);
    const [slotA, slotB] = draft.environments;
    expect(draft.activeTrafficId).toBeNull();
    expect(JSON.stringify(draft)).not.toMatch(/registry-secret|app-secret/);
    expect(draft.environments[0].envKeys).toEqual(['APP_TOKEN']);

    const input = { serviceId: draft.id, environmentLabel: 'slot-a', version: 'v1', dockerImage: 'ghcr.io/app:v1' };
    await deployVersion(input, actor);
    const staged = await waitForOperation(draft.id);
    expect(staged.environments[0].revision).toBe('v1');
    expect(staged.activeTrafficId).toBeNull();
    expect(ensureDockerContainer).toHaveBeenCalledWith(expect.objectContaining({ image: expect.stringContaining('@sha256:') }));
    await switchEnvironment({ serviceId: draft.id, toLabel: 'slot-a' }, actor);
    await expect(stopEnvironment({ serviceId: draft.id, environmentLabel: 'slot-a' }, actor)).rejects.toThrow('move traffic');

    await deployVersion({ ...input, environmentLabel: 'slot-b', version: 'v2' }, actor);
    await waitForOperation(draft.id);
    await recordHealth(slotB.id, 'unhealthy', undefined, 'superseded-release');
    expect((await getServiceDetails(draft.id)).environments[1].status).toBe('healthy');
    jest.mocked(applyTrafficChange).mockRejectedValueOnce(new Error('Caddy rejected'));
    await expect(switchEnvironment({ serviceId: draft.id, toLabel: 'slot-b' }, actor)).rejects.toThrow('Caddy');
    expect((await getServiceDetails(draft.id)).activeTrafficId).toBe(slotA.id);

    await recordHealth(slotB.id, 'unhealthy');
    await expect(switchEnvironment({ serviceId: draft.id, toLabel: 'slot-b', allowUnverified: true }, actor))
      .rejects.toThrow('health check');
    await recordHealth(slotB.id, 'unknown');
    await expect(switchEnvironment({ serviceId: draft.id, toLabel: 'slot-b' }, actor)).rejects.toThrow('unverified');
    const promoted = await switchEnvironment({ serviceId: draft.id, toLabel: 'slot-b', allowUnverified: true }, actor);
    expect(promoted.activeTrafficId).toBe(slotB.id);
    expect(promoted.previousLiveSlot).toBe('slot-a');
  });

  it('keeps production unassigned when Caddy rejects the initial route', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const app = await registerService(workload, actor);
    jest.mocked(applyTrafficChange).mockRejectedValueOnce(new Error('Caddy rejected the route.'));
    await deployVersion({
      serviceId: app.id, environmentLabel: 'slot-a', bothSlots: true, dockerImage: 'ghcr.io/app:v1',
    }, actor);
    const failed = await waitForOperation(app.id);
    expect(failed.activeTrafficId).toBeNull();
    expect(failed.environments.every((slot) => slot.containerState === 'running')).toBe(true);
    expect(failed.operations[0]).toMatchObject({
      status: 'failed', step: 'Routing production traffic to Slot A',
    });
  });

  it('deploys Compose and retries a failed image pull without returning the submitted YAML', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const composeYaml = 'services:\n  web:\n    image: ghcr.io/app:v2\n    expose: [4000]\n    environment:\n      KEY: compose-secret\n';
    const draft = await registerService({
      name: 'compose-app',
      environments: ['slot-a', 'slot-b'].map((label) => ({ label, runtimeKind: 'docker-compose', composeYaml })),
    }, actor);
    await updateServiceConfig({ serviceId: draft.id, autoFailover: true }, actor);
    jest.mocked(resolveReleaseImage).mockRejectedValueOnce(new Error('Could not pull the image.'));
    await deployVersion({ serviceId: draft.id, environmentLabel: 'slot-a', version: 'compose-v2', composeYaml }, actor);
    expect((await waitForOperation(draft.id)).operations[0]).toMatchObject({ status: 'failed', step: 'Resolving images' });
    await retryDeployment(draft.id, actor);
    const result = await waitForOperation(draft.id);
    expect(result.operations[0]).toMatchObject({ status: 'succeeded' });
    expect(result.autoFailover).toBe(true);
    expect(JSON.stringify(result)).not.toContain('compose-secret');
    expect(result.environments[0].images).toEqual([{ name: 'web', image: 'ghcr.io/app:v2' }]);
    expect(ensureDockerComposeProject).toHaveBeenCalledWith(expect.objectContaining({
      composeYaml: expect.stringContaining('@sha256:'),
    }));
  });
});
