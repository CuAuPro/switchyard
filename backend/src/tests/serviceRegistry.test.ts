import { setTimeout as delay } from 'node:timers/promises';
import { closeDatabase, initializeDatabase } from '../db/database.js';
import { createFirstAdmin } from '../db/users.js';
import { applyHostnameChange, applyTrafficChange, routingStatus, buildCaddyfileContents } from '../lib/caddyfile.js';
import { ensureDockerContainer, ensureDockerComposeProject, resolveReleaseImage, getDockerContainerState, stopDockerContainer, removeDockerContainer, stopDockerComposeProject, removeDockerComposeProject } from '../lib/docker.js';
import { HttpError } from '../middleware/errorHandler.js';
import {
  deployVersion, getServiceDetails, getSlotReleaseSource, previewService, recordHealth, registerService, retryDeployment,
  stopEnvironment, removeEnvironment, startEnvironment, switchEnvironment, updateServiceConfig,
} from '../services/serviceRegistry.js';

const workload = {
  name: 'orders', hostname: 'orders.localhost',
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
  beforeEach(() => {
    initializeDatabase(':memory:');
    jest.clearAllMocks();
    jest.mocked(getDockerContainerState).mockResolvedValue('running');
    jest.mocked(ensureDockerContainer).mockResolvedValue(undefined);
    jest.mocked(ensureDockerComposeProject).mockResolvedValue(undefined);
    jest.mocked(stopDockerContainer).mockResolvedValue(undefined);
    jest.mocked(removeDockerContainer).mockResolvedValue(undefined);
    jest.mocked(stopDockerComposeProject).mockResolvedValue(undefined);
    jest.mocked(removeDockerComposeProject).mockResolvedValue(undefined);
    jest.mocked(routingStatus).mockReturnValue('ready');
  });
  afterEach(closeDatabase);

  it('rejects unauthorized users and invalid app names', async () => {
    await expect(registerService(workload, { id: 'viewer', role: 'viewer' })).rejects.toBeInstanceOf(HttpError);
    expect(() => previewService({ ...workload, name: 'x'.repeat(121) })).toThrow('Choose an app name');
  });

  it('preserves a readable app name independently of its hostname and Docker identifier', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const app = await registerService({ ...workload, name: 'Frontend of App', hostname: 'ui.domain' }, actor);
    expect(app.name).toBe('Frontend of App');
    expect(app.hostname).toBe('ui.domain');
    expect(app.environments[0].containerName).toContain('frontend-of-app');
    expect(previewService({ ...workload, name: 'Backend of App', hostname: 'api.domain' }).name).toBe('Backend of App');
  });

  it('requires valid, independent hostnames and rejects console/derived-route conflicts', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    await registerService({ ...workload, hostname: 'ui.dashboard.example.com' }, actor);
    expect(() => previewService({ ...workload, name: 'other', hostname: 'staging-ui.dashboard.example.com' })).toThrow('already used');
    expect(() => previewService({ ...workload, name: 'other', hostname: 'console.localhost' })).toThrow('already used');
    expect(() => previewService({ ...workload, name: 'other', hostname: 'https://other.example.com' })).toThrow('valid hostname');
    const other = await registerService({ ...workload, name: 'other', hostname: 'api.other-project.net' }, actor);
    expect(other.hostname).toBe('api.other-project.net');
  });

  it('saves a confirmed hostname change without recreating containers and retains the old value on rejection', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const app = await registerService(workload, actor);
    jest.mocked(ensureDockerContainer).mockClear();
    const changed = await updateServiceConfig({ serviceId: app.id, hostname: 'API.Other-Project.Net' }, actor);
    expect(changed.hostname).toBe('api.other-project.net');
    expect(applyHostnameChange).toHaveBeenCalledWith(app.id, 'api.other-project.net', expect.any(Function));
    expect(ensureDockerContainer).not.toHaveBeenCalled();
    jest.mocked(applyHostnameChange).mockRejectedValueOnce(new Error('Caddy rejected the configuration.'));
    await expect(updateServiceConfig({ serviceId: app.id, hostname: 'new.example.com' }, actor)).rejects.toThrow('Caddy rejected');
    expect((await getServiceDetails(app.id)).hostname).toBe('api.other-project.net');
  });

  it('accepts repository Compose .env references with slot variables', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const composeYaml = 'services:\n  app:\n    image: example/app:1\n    expose: [8080]\n    env_file: .env\n';
    const app = await registerService({ name: 'compose-env', hostname: 'compose-env.localhost', environments: ['slot-a', 'slot-b'].map(label => ({ label, runtimeKind: 'docker-compose', composeYaml, envVars: { APP_TOKEN: 'synthetic-secret' } })) }, actor);
    expect(app.name).toBe('compose-env');
    expect(() => previewService({ name: 'bad-env', hostname: 'bad-env.localhost', environments: ['slot-a', 'slot-b'].map(label => ({ label, runtimeKind: 'docker-compose', composeYaml: composeYaml.replace('env_file: .env', 'env_file: /host/secrets') })) })).toThrow('only env_file: .env');
  });

  it.each(['docker', 'docker-compose'] as const)('deploys to stopped production for %s while preserving its route and the other slot', async (runtimeKind) => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const composeYaml = 'services:\n  app:\n    image: ghcr.io/app:v1\n    expose: [4000]\n';
    const config = runtimeKind === 'docker' ? workload : { name: 'compose-prod', hostname: 'compose-prod.localhost', environments: ['slot-a', 'slot-b'].map(label => ({ label, runtimeKind, composeYaml })) };
    const app = await registerService(config, actor);
    const release = runtimeKind === 'docker' ? { dockerImage: 'ghcr.io/app:v1' } : { composeYaml };
    await deployVersion({ serviceId: app.id, environmentLabel: 'slot-a', bothSlots: true, ...release }, actor);
    const initial = await waitForOperation(app.id);
    const production = initial.environments.find(slot => slot.isActive)!;
    const other = initial.environments.find(slot => !slot.isActive)!;
    await expect(deployVersion({ serviceId: app.id, environmentLabel: production.label, ...release }, actor)).rejects.toThrow('Stop the production slot');
    let state: 'running' | 'stopped' | 'unknown' = 'running';
    jest.mocked(getDockerContainerState).mockImplementation(async name => name === production.containerName ? state : 'running');
    const stop = runtimeKind === 'docker' ? stopDockerContainer : stopDockerComposeProject;
    jest.mocked(stop).mockImplementation(async () => { state = 'stopped'; });
    await stopEnvironment({ serviceId: app.id, environmentLabel: production.label, confirmProductionStop: true }, actor);
    state = 'unknown';
    await expect(deployVersion({ serviceId: app.id, environmentLabel: production.label, ...release }, actor)).rejects.toThrow('Stop the production slot');
    state = 'stopped';
    const start = runtimeKind === 'docker' ? ensureDockerContainer : ensureDockerComposeProject;
    jest.mocked(start).mockImplementation(async () => { state = 'running'; });
    const otherRevision = other.revision;
    const trafficSwitches = jest.mocked(applyTrafficChange).mock.calls.length;
    jest.mocked(ensureDockerContainer).mockClear();
    jest.mocked(ensureDockerComposeProject).mockClear();
    await deployVersion({ serviceId: app.id, environmentLabel: production.label, version: 'production-v2', ...release }, actor);
    const deployed = await waitForOperation(app.id);
    expect(deployed.operations[0].status).toBe('succeeded');
    expect(deployed.activeTrafficId).toBe(production.id);
    expect(deployed.environments.find(slot => slot.id === production.id)).toMatchObject({ isActive: true, revision: 'production-v2', containerState: 'running' });
    expect(deployed.environments.find(slot => slot.id === other.id)?.revision).toBe(otherRevision);
    expect(jest.mocked(start)).toHaveBeenCalledTimes(1);
    expect(jest.mocked(applyTrafficChange)).toHaveBeenCalledTimes(trafficSwitches);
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
    await expect(stopEnvironment({ serviceId: draft.id, environmentLabel: 'slot-a' }, actor)).rejects.toThrow('Confirm stopping the production');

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
      name: 'compose-app', hostname: 'compose-app.localhost',
      environments: ['slot-a', 'slot-b'].map((label) => ({ label, runtimeKind: 'docker-compose', composeYaml })),
    }, actor);
    expect(getSlotReleaseSource(draft.id, 'slot-a', actor).composeYaml).toBe(composeYaml);
    expect(() => getSlotReleaseSource(draft.id, 'slot-a', { id: 'viewer', role: 'viewer' })).toThrow();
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
    expect(getSlotReleaseSource(draft.id, 'slot-a', actor).composeYaml).toBe(composeYaml);
    const nextYaml = composeYaml.replace('ghcr.io/app:v2', 'ghcr.io/app:v3');
    await deployVersion({ serviceId: draft.id, environmentLabel: 'slot-b', composeYaml: nextYaml }, actor);
    await waitForOperation(draft.id);
    expect(getSlotReleaseSource(draft.id, 'slot-b', actor).composeYaml).toBe(nextYaml);
    expect(getSlotReleaseSource(draft.id, 'slot-a', actor).composeYaml).toBe(composeYaml);

    expect(ensureDockerComposeProject).toHaveBeenCalledWith(expect.objectContaining({
      composeYaml: expect.stringContaining('@sha256:'),
    }));
  });
  it('requires explicit production-stop confirmation, preserves the production route, and allows restart', async () => {
    const actor = createFirstAdmin({
      email: 'admin@example.test',
      name: 'Admin',
      passwordHash: 'unused',
    })!;
    const app = await registerService(workload, actor);
    await deployVersion(
      {
        serviceId: app.id,
        environmentLabel: 'slot-a',
        bothSlots: true,
        dockerImage: 'ghcr.io/app:v1',
      },
      actor,
    );
    const running = await waitForOperation(app.id);
    const production = running.environments.find((slot) => slot.isActive)!;
    const input = { serviceId: app.id, environmentLabel: production.label };
    await expect(stopEnvironment(input, actor)).rejects.toThrow('Confirm stopping the production');
    expect(stopDockerContainer).not.toHaveBeenCalled();
    await expect(
      stopEnvironment({ ...input, confirmProductionStop: true }, { id: 'viewer', role: 'viewer' }),
    ).rejects.toBeInstanceOf(HttpError);
    jest.mocked(routingStatus).mockReturnValue('uncertain');
    await expect(stopEnvironment({ ...input, confirmProductionStop: true }, actor)).rejects.toThrow(
      'move traffic',
    );
    jest.mocked(routingStatus).mockReturnValue('ready');
    await expect(removeEnvironment(input, actor)).rejects.toThrow('move traffic');
    let state: 'running' | 'stopped' = 'running';
    jest
      .mocked(getDockerContainerState)
      .mockImplementation(async (name) => (name === production.containerName ? state : 'running'));
    jest.mocked(stopDockerContainer).mockImplementation(async () => {
      state = 'stopped';
    });
    const stopped = await stopEnvironment({ ...input, confirmProductionStop: true }, actor);
    expect(stopped.activeTrafficId).toBe(production.id);
    expect(stopped.environments.find((slot) => slot.id === production.id)).toMatchObject({
      containerState: 'stopped',
      isActive: true,
    });
    jest.mocked(ensureDockerContainer).mockImplementation(async () => {
      state = 'running';
    });
    const restarted = await startEnvironment(input, actor);
    expect(restarted.environments.find((slot) => slot.id === production.id)).toMatchObject({
      containerState: 'running',
      isActive: true,
    });
  });

  it.each(['docker', 'docker-compose'] as const)(
    'reports a removed %s runtime as missing and recreates its saved release',
    async (runtimeKind) => {
      const actor = createFirstAdmin({
        email: 'admin@example.test',
        name: 'Admin',
        passwordHash: 'unused',
      })!;
      const composeYaml = 'services:\n  app:\n    image: ghcr.io/app:v1\n    expose: [4000]\n';
      const config =
        runtimeKind === 'docker'
          ? workload
          : {
              name: 'compose-lifecycle', hostname: 'compose-lifecycle.localhost',
              environments: ['slot-a', 'slot-b'].map((label) => ({
                label,
                runtimeKind,
                composeYaml,
              })),
            };
      const app = await registerService(config, actor);
      await deployVersion(
        {
          serviceId: app.id,
          environmentLabel: 'slot-a',
          bothSlots: true,
          ...(runtimeKind === 'docker' ? { dockerImage: 'ghcr.io/app:v1' } : { composeYaml }),
        },
        actor,
      );
      const running = await waitForOperation(app.id);
      const preview = running.environments.find((slot) => !slot.isActive)!;
      const input = { serviceId: app.id, environmentLabel: preview.label };
      await expect(removeEnvironment(input, actor)).rejects.toThrow('Stop the slot');
      let state: 'running' | 'stopped' | 'missing' = 'running';
      jest
        .mocked(getDockerContainerState)
        .mockImplementation(async (name) => (name === preview.containerName ? state : 'running'));
      jest.mocked(stopDockerContainer).mockImplementation(async () => {
        state = 'stopped';
      });
      jest.mocked(stopDockerComposeProject).mockImplementation(async () => {
        state = 'stopped';
      });
      const stopped = await stopEnvironment(input, actor);
      expect(stopped.environments.find((slot) => slot.id === preview.id)?.containerState).toBe(
        'stopped',
      );
      jest.mocked(removeDockerContainer).mockImplementation(async () => {
        state = 'missing';
      });
      jest.mocked(removeDockerComposeProject).mockImplementation(async () => {
        state = 'missing';
      });
      const removed = await removeEnvironment(input, actor);
      expect(removed.environments.find((slot) => slot.id === preview.id)).toMatchObject({
        containerState: 'missing',
        revision: preview.revision,
      });
      expect(
        (await getServiceDetails(app.id)).environments.find((slot) => slot.id === preview.id)
          ?.containerState,
      ).toBe('missing');
      jest.mocked(ensureDockerContainer).mockImplementation(async () => {
        state = 'running';
      });
      jest.mocked(ensureDockerComposeProject).mockImplementation(async () => {
        state = 'running';
      });
      const recreated = await startEnvironment(input, actor);
      expect(recreated.environments.find((slot) => slot.id === preview.id)).toMatchObject({
        containerState: 'running',
        revision: preview.revision,
      });
    },
  );

  it('distinguishes a missing container from an unreachable Docker runtime during refresh', async () => {
    const actor = createFirstAdmin({
      email: 'admin@example.test',
      name: 'Admin',
      passwordHash: 'unused',
    })!;
    const app = await registerService(workload, actor);
    jest.mocked(getDockerContainerState).mockResolvedValue('missing');
    expect(
      (await getServiceDetails(app.id)).environments.every(
        (slot) => slot.containerState === 'missing',
      ),
    ).toBe(true);
    jest.mocked(getDockerContainerState).mockResolvedValue('unknown');
    expect(
      (await getServiceDetails(app.id)).environments.every(
        (slot) => slot.containerState === 'unknown',
      ),
    ).toBe(true);
    jest.mocked(getDockerContainerState).mockResolvedValue('missing');
    expect(
      (await getServiceDetails(app.id)).environments.every(
        (slot) => slot.containerState === 'missing',
      ),
    ).toBe(true);
  });
  it('deploys private image slots by default and routes Caddy over their container ports', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const app = await registerService(workload, actor);
    expect(app.environments.every(slot => slot.publishHostPorts === false && slot.hostPort === null)).toBe(true);
    await deployVersion({ serviceId: app.id, environmentLabel: 'slot-a', bothSlots: true, dockerImage: 'ghcr.io/app:v1' }, actor);
    const running = await waitForOperation(app.id);
    expect(running.environments.every(slot => slot.containerState === 'running' && slot.hostPort === null)).toBe(true);
    for (const [options] of jest.mocked(ensureDockerContainer).mock.calls) {
      expect(options.hostPort).toBeUndefined();
      expect(options.network).toBe('test-network');
    }
    const caddy = await buildCaddyfileContents();
    expect(caddy).toContain(`reverse_proxy http://${running.environments[0].containerName}:4000`);
  });

  it('keeps publication opt-in per slot and removes existing host bindings on the next deployment', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const app = await registerService({ ...workload, environments: workload.environments.map(slot => ({ ...slot, publishHostPorts: true })) }, actor);
    const ports = app.environments.map(slot => slot.hostPort);
    expect(ports.every(port => typeof port === 'number' && port > 0)).toBe(true);
    expect(new Set(ports).size).toBe(2);
    await deployVersion({ serviceId: app.id, environmentLabel: 'slot-a', bothSlots: true, dockerImage: 'ghcr.io/app:v1' }, actor);
    const running = await waitForOperation(app.id);
    const preview = running.environments.find(slot => !slot.isActive)!;
    jest.mocked(ensureDockerContainer).mockClear();
    const saved = await updateServiceConfig({ serviceId: app.id, environments: [{ label: preview.label, publishHostPorts: false }] }, actor);
    expect(ensureDockerContainer).not.toHaveBeenCalled();
    expect(saved.environments.find(slot => slot.id === preview.id)).toMatchObject({ publishHostPorts: false, hostPort: preview.hostPort });
    await deployVersion({ serviceId: app.id, environmentLabel: preview.label, dockerImage: 'ghcr.io/app:v2' }, actor);
    const changed = await waitForOperation(app.id);
    expect(changed.environments.find(slot => slot.id === preview.id)).toMatchObject({ publishHostPorts: false, hostPort: null, containerState: 'running' });
    expect(changed.environments.find(slot => slot.isActive)?.publishHostPorts).toBe(true);
    expect(jest.mocked(ensureDockerContainer).mock.calls[0][0].hostPort).toBeUndefined();
  });

  it('applies an enabled slot setting when recreating a previously private image', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const app = await registerService(workload, actor);
    await deployVersion({ serviceId: app.id, environmentLabel: 'slot-a', dockerImage: 'ghcr.io/app:v1' }, actor);
    await waitForOperation(app.id);
    await updateServiceConfig({ serviceId: app.id, environments: [{ label: 'slot-a', publishHostPorts: true }] }, actor);
    const changed = await startEnvironment({ serviceId: app.id, environmentLabel: 'slot-a' }, actor);
    expect(changed.environments[0].publishHostPorts).toBe(true);
    expect(changed.environments[0].hostPort).toEqual(expect.any(Number));
    expect(jest.mocked(ensureDockerContainer).mock.calls.at(-1)?.[0].hostPort).toEqual(expect.any(Number));
  });

  it('exposes only the Compose healthcheck detection flag for UI settings', async () => {
    const actor = createFirstAdmin({ email: 'admin@example.test', name: 'Admin', passwordHash: 'unused' })!;
    const composeYaml = 'services:\n  app:\n    image: example/app:1\n    expose: [8080]\n    healthcheck:\n      test: [CMD, check]\n';
    const app = await registerService({ name: 'compose-health', hostname: 'compose-health.localhost', healthCheckMode: 'disabled', environments: ['slot-a', 'slot-b'].map(label => ({ label, runtimeKind: 'docker-compose', composeYaml })) }, actor);
    expect(app.composeHasHealthcheck).toBe(true);
    expect(app.healthCheckMode).toBe('disabled');
    expect(JSON.stringify(app)).not.toContain('test: [CMD, check]');
  });

});
