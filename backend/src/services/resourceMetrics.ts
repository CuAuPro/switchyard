import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { findService, listServicesWithEnvironments } from '../db/services.js';
import { pruneResourceSamples, readResourceSamples, saveResourceSample } from '../db/resourceSamples.js';
import { parseEnvironmentMetadata } from '../lib/environmentMetadata.js';
import { HttpError } from '../middleware/errorHandler.js';

const execFileAsync = promisify(execFile);
const docker = async (args: string[]) =>
  (await execFileAsync('docker', args, { timeout: 8000, maxBuffer: 2 * 1024 * 1024 })).stdout;

export type Resources = {
  cpuPercent: number | null;
  memoryBytes: number | null;
  memoryLimitBytes: number | null;
  networkRxBytesPerSecond: number | null;
  networkTxBytesPerSecond: number | null;
  diskReadBytesPerSecond: number | null;
  diskWriteBytesPerSecond: number | null;
};
type Counters = { networkRx: number | null; networkTx: number | null; diskRead: number | null; diskWrite: number | null };
type Previous = { at: number; started: string; counters: Counters };
type Container = {
  id: string; name: string; service: string; state: string;
  started: string;
};
export type ContainerMetrics = Omit<Container, 'started'> & Resources;
export type SlotMetrics = Resources & {
  environmentId: string; label: string; containers: ContainerMetrics[];
};
type ResourceSample = { timestamp: string; slots: (Resources & { environmentId: string })[] };
export type ResourceMetrics = { timestamp: string; slots: SlotMetrics[]; history: ResourceSample[] };

const previous = new Map<string, Previous>();
const empty = (): Resources => ({
  cpuPercent: null, memoryBytes: null, memoryLimitBytes: null,
  networkRxBytesPerSecond: null, networkTxBytesPerSecond: null,
  diskReadBytesPerSecond: null, diskWriteBytesPerSecond: null,
});

export function parseBytes(raw: string | undefined): number | null {
  const match = raw?.trim().match(/^(\d+(?:\.\d+)?)\s*(B|[KMGTPE]i?B)$/i);
  if (!match) return null;
  const unit = match[2].toUpperCase();
  const index = 'BKMGTPE'.indexOf(unit[0]);
  return Number(match[1]) * (unit.includes('I') ? 1024 : 1000) ** index;
}

export function counterRate(now: number | null, before: number | null | undefined, elapsed: number) {
  return now !== null && before != null && elapsed > 0 && elapsed <= 30 && now >= before
    ? (now - before) / elapsed : null;
}

function sum(containers: ContainerMetrics[], key: keyof Resources) {
  const running = containers.filter((container) => container.state === 'running');
  if (!running.length || running.some((container) => container[key] === null)) return null;
  return running.reduce((total, container) => total + (container[key] ?? 0), 0);
}

function totals(containers: ContainerMetrics[]): Resources {
  const keys = Object.keys(empty()) as (keyof Resources)[];
  return Object.fromEntries(keys.map((key) => [key, sum(containers, key)])) as Resources;
}

async function collect(serviceId: string): Promise<ResourceMetrics> {
  const app = findService(serviceId);
  if (!app) throw new HttpError(404, 'App not found.');
  const groups = await Promise.all(app.environments.map(async (slot) => {
    const meta = parseEnvironmentMetadata(slot.metadata);
    const filter = meta.runtimeKind === 'docker-compose' && meta.composeProjectName
      ? 'label=com.docker.compose.project=' + meta.composeProjectName
      : 'name=^/' + (meta.containerName ?? 'switchyard-' + app.name + '-' + slot.label) + '$';
    const ids = (await docker(['ps', '-aq', '--no-trunc', '--filter', filter])).trim().split(/\s+/).filter(Boolean);
    if (!ids.length) return { slot, containers: [] as Container[] };
    const output = await docker(['inspect', '--format', '{{json .}}', ...ids]);
    const inspected = JSON.parse('[' + output.trim().split('\n').join(',') + ']') as {
      Id: string; Name: string; State: { Status: string; StartedAt: string };
      Config: { Labels: Record<string, string> | null };
    }[];
    return { slot, containers: inspected.map((item) => ({
      id: item.Id, name: item.Name.replace(/^\//, ''),
      service: item.Config.Labels?.['com.docker.compose.service'] ?? app.name,
      state: item.State.Status, started: item.State.StartedAt,
    })) };
  }));
  const running = groups.flatMap((group) => group.containers).filter((container) => container.state === 'running');
  const stats = new Map<string, Record<string, string>>();
  if (running.length) {
    const output = await docker(['stats', '--no-stream', '--no-trunc', '--format', '{{json .}}', ...running.map((container) => container.id)]);
    for (const line of output.trim().split('\n').filter(Boolean)) {
      const sample = JSON.parse(line) as Record<string, string>;
      stats.set(sample.ID, sample);
    }
  }
  const at = Date.now();
  for (const [id, sample] of previous) if (at - sample.at > 60000) previous.delete(id);
  return {
    timestamp: new Date(at).toISOString(),
    history: [],
    slots: groups.map(({ slot, containers }) => {
      const samples: ContainerMetrics[] = containers.map(({ started, ...container }) => {
        const values = stats.get(container.id);
        if (!values || container.state !== 'running') {
          previous.delete(container.id);
          return { ...container, ...empty() };
        }
        const [used, limit] = (values.MemUsage ?? '').split('/');
        const [rx, tx] = (values.NetIO ?? '').split('/');
        const [read, written] = (values.BlockIO ?? '').split('/');
        const counters: Counters = {
          networkRx: parseBytes(rx), networkTx: parseBytes(tx), diskRead: parseBytes(read), diskWrite: parseBytes(written),
        };
        const before = previous.get(container.id);
        const baseline = before?.started === started ? before : undefined;
        const elapsed = baseline ? (at - baseline.at) / 1000 : 0;
        previous.set(container.id, { at, started, counters });
        const cpu = Number.parseFloat(values.CPUPerc);
        return {
          ...container,
          cpuPercent: Number.isFinite(cpu) ? cpu : null,
          memoryBytes: parseBytes(used), memoryLimitBytes: parseBytes(limit),
          networkRxBytesPerSecond: counterRate(counters.networkRx, baseline?.counters.networkRx, elapsed),
          networkTxBytesPerSecond: counterRate(counters.networkTx, baseline?.counters.networkTx, elapsed),
          diskReadBytesPerSecond: counterRate(counters.diskRead, baseline?.counters.diskRead, elapsed),
          diskWriteBytesPerSecond: counterRate(counters.diskWrite, baseline?.counters.diskWrite, elapsed),
        };
      });
      return { environmentId: slot.id, label: slot.label, containers: samples, ...totals(samples) };
    }),
  };
}

export function getResourceMetrics(serviceId: string): ResourceMetrics {
  if (!findService(serviceId)) throw new HttpError(404, 'App not found.');
  const samples = readResourceSamples(serviceId);
  const latest = samples[samples.length - 1];
  if (latest && Date.now() - Date.parse(latest.timestamp) > 30000) {
    throw new HttpError(503, 'Resource metrics are unavailable. Check the Docker connection.');
  }
  return {
    timestamp: latest?.timestamp ?? new Date().toISOString(),
    slots: latest?.slots ?? [],
    history: samples.map((sample) => ({
      timestamp: sample.timestamp,
      slots: sample.slots.map(({ environmentId, ...slot }) => {
        const values = Object.fromEntries((Object.keys(empty()) as (keyof Resources)[]).map((key) => [key, slot[key]]));
        return { environmentId, ...values } as Resources & { environmentId: string };
      }),
    })),
  };
}

/** One server-owned collector. Reading metrics never launches Docker commands. */
export function startResourceMonitor() {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    const started = Date.now();
    try {
      pruneResourceSamples();
      const apps = listServicesWithEnvironments();
      await Promise.all(apps.map(async (app) => {
        try {
          const sample = await collect(app.id);
          if (!stopped) saveResourceSample(app.id, sample.timestamp, sample.slots);
        } catch (error) {
          console.error('[RESOURCES] Could not sample app', app.name, error);
        }
      }));
    } catch (error) {
      console.error('[RESOURCES] Collection failed', error);
    } finally {
      if (!stopped) {
        timer = setTimeout(() => { void tick(); }, Math.max(0, 10000 - (Date.now() - started)));
        timer.unref();
      }
    }
  };
  void tick();
  return () => { stopped = true; clearTimeout(timer); };
}
