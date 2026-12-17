import { getResourceMetrics, startResourceMonitor } from '../services/resourceMetrics.js';
import { execFile } from 'node:child_process';
import { closeDatabase, getDatabase, initializeDatabase } from '../db/database.js';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

jest.mock('node:child_process', () => ({
  execFile: jest.fn((_command: string, args: string[], _options: unknown,
    done: (error: Error | null, output?: { stdout: string }) => void) => {
    let stdout = '';
    if (args[0] === 'ps') stdout = 'container-id';
    if (args[0] === 'inspect') stdout = JSON.stringify({
      Id: 'container-id', Name: '/metrics-app-slot-a',
      State: { Status: 'running', StartedAt: '2026-01-01T00:00:00Z' }, Config: { Labels: {} },
    });
    if (args[0] === 'stats') stdout = JSON.stringify({
      ID: 'container-id', CPUPerc: '10%', MemUsage: '10MiB / 1GiB', NetIO: '20kB / 10kB', BlockIO: '0B / 0B',
    });
    done(null, { stdout });
  }),
}));

describe('shared resource sampling', () => {
  let directory: string;
  let filename: string;
  let stop: (() => void) | undefined;
  beforeEach(() => {
    jest.useFakeTimers({ now: Date.parse('2026-01-01T01:00:00Z') });
    directory = mkdtempSync(join(tmpdir(), 'switchyard-resources-'));
    filename = join(directory, 'test.db');
    initializeDatabase(filename);
    getDatabase().prepare(`INSERT INTO "Service" (id, name, updatedAt) VALUES ('app', 'metrics-app', '')`).run();
    getDatabase().prepare(`INSERT INTO "ServiceEnvironment" (id, serviceId, label, targetUrl, metadata)
      VALUES ('slot', 'app', 'slot-a', 'http://localhost', ?)`)
      .run(JSON.stringify({ containerName: 'metrics-app-slot-a' }));
    jest.mocked(execFile).mockClear();
  });
  afterEach(() => {
    stop?.();
    closeDatabase();
    jest.useRealTimers();
    for (const name of readdirSync(directory)) unlinkSync(join(directory, name));
    rmdirSync(directory);
  });

  it('collects without viewers, serves sessions without Docker work, and restores persisted history', async () => {
    stop = startResourceMonitor();
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(10000);
    // Both samples were collected before any session requested metrics.
    const first = getResourceMetrics('app');
    expect(first.history).toHaveLength(2);
    expect(first.slots[0].networkRxBytesPerSecond).toBe(0);
    const calls = jest.mocked(execFile).mock.calls.length;
    expect(getResourceMetrics('app')).toEqual(first);
    expect(getResourceMetrics('app')).toEqual(first);
    expect(jest.mocked(execFile).mock.calls).toHaveLength(calls);
    stop();
    closeDatabase();
    initializeDatabase(filename);
    expect(getResourceMetrics('app')).toEqual(first);
  });

  it('retains only the last thirty minutes and removes samples when their app is deleted', async () => {
    stop = startResourceMonitor();
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.mocked(execFile).mock.calls.filter((call) => call[1]?.[0] === 'stats')).toHaveLength(1);
    stop();
    jest.setSystemTime(Date.now() + 31 * 60 * 1000);
    stop = startResourceMonitor();
    await jest.advanceTimersByTimeAsync(0);
    expect(getResourceMetrics('app').history).toHaveLength(1);
    expect(getResourceMetrics('app').slots[0].networkRxBytesPerSecond).toBeNull();
    expect(getDatabase().prepare('SELECT count(*) AS count FROM "ResourceSample"').get()).toEqual({ count: 1 });
    getDatabase().prepare('DELETE FROM "Service" WHERE id = ?').run('app');
    expect(getDatabase().prepare('SELECT count(*) AS count FROM "ResourceSample"').get()).toEqual({ count: 0 });
    expect(() => getResourceMetrics('app')).toThrow('App not found.');
  });
});
