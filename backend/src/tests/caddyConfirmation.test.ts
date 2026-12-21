describe('Caddy configuration confirmation', () => {
  afterEach(() => jest.restoreAllMocks());

  async function router() {
    jest.resetModules();
    const { env } = jest.requireMock('../config/env');
    env.routerHttpPort = undefined;
    jest.doMock('../db/services', () => ({ listServicesWithEnvironments: () => [] }));
    return jest.requireActual('../lib/caddyfile');
  }

  const requested = { apps: { http: { servers: { srv0: { listen: [':443'], routes: [] } } } }, admin: { listen: ':2019' } };

  it('confirms HTTPS-only config without a revision response or HTTP listener', async () => {
    const { regenerateCaddyfile, routingStatus } = await router();
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: requested })))
      .mockResolvedValueOnce(new Response(''))
      // Equivalent objects can have a different key order.
      .mockResolvedValueOnce(new Response(JSON.stringify({ admin: requested.admin, apps: requested.apps })));
    await expect(regenerateCaddyfile()).resolves.toBe('http://router.invalid:2019/load');
    expect(routingStatus()).toBe('ready');
    expect(fetchMock.mock.calls[0][1]?.body).not.toMatch(/^:80 \{/m);
    expect(fetchMock.mock.calls[1]).toEqual([
      'http://router.invalid:2019/load', expect.objectContaining({ body: JSON.stringify(requested), headers: { 'Content-Type': 'application/json' } }),
    ]);
    expect(fetchMock.mock.calls[2][0]).toBe('http://router.invalid:2019/config/');
  });

  it('blocks traffic commits when Caddy returns a different configuration', async () => {
    const { applyTrafficChange, routingStatus } = await router();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).endsWith('/adapt')) return new Response(JSON.stringify({ result: requested }));
      if (String(url).endsWith('/config/')) return new Response('{}');
      return new Response('');
    });
    const commit = jest.fn();
    await expect(applyTrafficChange({ serviceId: 'app' }, commit)).rejects.toThrow('could not confirm');
    expect(commit).not.toHaveBeenCalled();
    expect(routingStatus()).toBe('uncertain');
  });

  it('does not load a configuration when adaptation fails', async () => {
    const { regenerateCaddyfile } = await router();
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 400 }));
    await expect(regenerateCaddyfile()).rejects.toThrow('adaptation');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
