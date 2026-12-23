import { hostnameFamily, normalizeHostname } from '../lib/hostnames.js';

describe('independent hostnames', () => {
  it('normalizes names and supports local development', () => {
    expect(normalizeHostname(' UI.DASHBOARD.Example.COM. ')).toBe('ui.dashboard.example.com');
    expect(hostnameFamily('ui.localhost')).toEqual(['ui.localhost', 'staging-ui.localhost', 'slot-a-ui.localhost', 'slot-b-ui.localhost']);
  });
  it.each(['', 'https://ui.example.com', 'ui.example.com:443', '*.example.com', 'ui.example.com/path', '127.0.0.1', 'a..com', '-a.example', 'a-.example', 'a b.example'])('rejects %s', host => {
    expect(() => normalizeHostname(host)).toThrow('valid hostname');
  });
  it('rejects valid production labels too long for generated slot/staging labels', () => {
    expect(() => hostnameFamily('a'.repeat(60) + '.example.com')).toThrow('valid hostname');
  });
});

describe('hostname routing changes', () => {
  const app = (id: string, hostname: string | null, services: string[] = []) => ({
    id, name: id, hostname, activeTrafficId: 'a',
    environments: ['a', 'b'].map((id, index) => ({ id, label: index ? 'slot-b' : 'slot-a', revision: 'v1', targetUrl: `http://slot-${id}:8080`, metadata: {
      containerName: `slot-${id}`, appPort: 8080,
      composeRoutes: services.map(serviceName => ({ serviceName, alias: `slot-${id}-${serviceName}`, port: 8080 })),
    } })),
  });
  let records: ReturnType<typeof app>[];
  async function router() {
    jest.resetModules();
    const { env } = jest.requireMock('../config/env');
    Object.assign(env, { consoleHost: 'console.internal.example.org', routerBehindProxy: true });
    jest.doMock('../db/services', () => ({ listServicesWithEnvironments: () => records }));
    return jest.requireActual('../lib/caddyfile');
  }
  beforeEach(() => { records = [app('dashboard', 'ui.dashboard.example.com'), app('other', 'api.other-project.net')]; });
  afterEach(() => jest.restoreAllMocks());

  it('routes unrelated app domains and an independent console hostname', async () => {
    const { buildCaddyfileContents } = await router();
    const contents = await buildCaddyfileContents();
    for (const host of ['console.internal.example.org', 'ui.dashboard.example.com', 'staging-ui.dashboard.example.com', 'api.other-project.net']) expect(contents).toContain(`http://${host}`);
  });
  it('keeps unconfigured existing apps unrouted and supports multi-service Compose hostnames', async () => {
    records = [app('legacy', null), app('compose', 'ui.project.example.com', ['web', 'api'])];
    const { publicRoutes, buildCaddyfileContents } = await router();
    expect(publicRoutes(records[0])).toEqual([]);
    const contents = await buildCaddyfileContents();
    expect(contents).toContain('http://ui--web.project.example.com');
    expect(contents).toContain('http://staging-ui--api.project.example.com');
  });
  it('rejects collisions with console, app, derived slot, and Compose service routes', async () => {
    const { assertHostnameAvailable } = await router();
    for (const hostname of ['console.internal.example.org', 'ui.dashboard.example.com', 'staging-ui.dashboard.example.com', 'slot-a-ui.dashboard.example.com']) {
      expect(() => assertHostnameAvailable(app('new', hostname))).toThrow('already used');
    }
    records.push(app('compose', 'ui.project.example.com', ['web', 'api']));
    expect(() => assertHostnameAvailable(app('new', 'ui--web.project.example.com'))).toThrow('already used');
  });
  it('confirms candidate Caddy config before committing the new hostname', async () => {
    const { applyHostnameChange } = await router();
    let loaded: unknown = {};
    const bodies: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      if (String(url).endsWith('/adapt')) {
        bodies.push(String(options?.body));
        return new Response(JSON.stringify({ result: { candidate: String(options?.body) } }));
      }
      if (String(url).endsWith('/load')) { loaded = JSON.parse(String(options?.body)); return new Response(''); }
      return new Response(JSON.stringify(loaded));
    });
    const commit = jest.fn(() => { records[0].hostname = 'ui.new-project.net'; });
    const environments = records[0].environments.map(slot => ({ ...slot, metadata: { ...slot.metadata, appPort: 9090 } }));
    await applyHostnameChange('dashboard', 'ui.new-project.net', commit, environments);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(bodies[0]).toContain('http://ui.new-project.net');
    expect(bodies[0]).toContain('reverse_proxy http://slot-a:9090');
    expect(bodies[0]).not.toContain('http://ui.dashboard.example.com');
  });
  it.each(['load rejection', 'confirmation mismatch', 'database failure'])('restores previous routing after %s', async failure => {
    const { applyHostnameChange } = await router();
    const bodies: string[] = [];
    let loaded: unknown = {};
    let loads = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      if (String(url).endsWith('/adapt')) { bodies.push(String(options?.body)); return new Response(JSON.stringify({ result: { candidate: String(options?.body) } })); }
      if (String(url).endsWith('/load')) {
        loads++;
        if (loads === 1 && failure === 'load rejection') return new Response('', { status: 400 });
        loaded = JSON.parse(String(options?.body)); return new Response('');
      }
      return new Response(JSON.stringify(loads === 1 && failure === 'confirmation mismatch' ? {} : loaded));
    });
    const commit = jest.fn(() => { if (failure === 'database failure') throw new Error('Database failed'); });
    await expect(applyHostnameChange('dashboard', 'ui.new-project.net', commit)).rejects.toThrow();
    expect(commit).toHaveBeenCalledTimes(failure === 'database failure' ? 1 : 0);
    expect(records[0].hostname).toBe('ui.dashboard.example.com');
    expect(bodies[bodies.length - 1]).toContain('http://ui.dashboard.example.com');
  });
});
