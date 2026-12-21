describe('routing behind an HTTPS reverse proxy', () => {
  const service = {
    id: 'app', name: 'app', hostname: 'app.example.com', activeTrafficId: 'a',
    environments: [
      { id: 'a', label: 'slot-a', revision: 'v1', targetUrl: 'http://slot-a:8080', metadata: { containerName: 'slot-a', appPort: 8080 } },
      { id: 'b', label: 'slot-b', revision: 'v2', targetUrl: 'http://slot-b:8080', metadata: { containerName: 'slot-b', appPort: 8080 } },
    ],
  };
  async function router(settings: Record<string, unknown> = {}) {
    jest.resetModules();
    const { env } = jest.requireMock('../config/env');
    Object.assign(env, { consoleHost: 'console.example.com', routerBehindProxy: true, routerHttpPort: 8910 }, settings);
    jest.doMock('../db/services', () => ({ listServicesWithEnvironments: () => [service] }));
    return jest.requireActual('../lib/caddyfile');
  }

  it('uses HTTP internally with public HTTPS URLs and the original staging naming', async () => {
    const { publicUrl, publicRoutes, buildCaddyfileContents } = await router();
    expect(publicUrl('console.example.com')).toBe('https://console.example.com');
    expect(publicRoutes(service)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'live', url: 'https://app.example.com', slot: 'slot-a' }),
      expect.objectContaining({ kind: 'preview', url: 'https://staging-app.example.com', slot: 'slot-b' }),
    ]));
    const contents = await buildCaddyfileContents();
    expect(contents).toContain('auto_https off');
    expect(contents).toContain('http://console.example.com');
    expect(contents).toContain('http://app.example.com');
    expect(contents).toContain('http://staging-app.example.com');
    expect(contents).toContain('reverse_proxy http://slot-a:8080');
    expect(contents).toContain('reverse_proxy http://slot-b:8080');
    expect(contents).toContain('header_up X-Forwarded-Proto https');
    expect(contents).toContain('header_up X-Forwarded-Port 443');
    expect(contents).not.toContain('https://');
    expect(contents).not.toContain('8910');
    // Promotion changes which internal container receives production traffic.
    const promoted = await buildCaddyfileContents({ serviceId: 'app', environmentId: 'b' });
    expect(promoted).toMatch(/http:\/\/app\.example\.com \{[^}]*reverse_proxy http:\/\/slot-b:8080/);
    expect(promoted).toMatch(/http:\/\/staging-app\.example\.com \{[^}]*reverse_proxy http:\/\/slot-a:8080/);
  });

  it('works on a shared Docker network without a published host port', async () => {
    const { publicUrl, buildCaddyfileContents } = await router({ routerHttpPort: undefined });
    expect(publicUrl('app.example.com')).toBe('https://app.example.com');
    expect(await buildCaddyfileContents()).toContain('http://console.example.com');
  });

  it('leaves TLS to the outer proxy even if old custom certificate settings remain', async () => {
    const { buildCaddyfileContents } = await router({ caddyTlsCertFile: '/certs/unused.crt', caddyTlsKeyFile: '/certs/unused.key' });
    const contents = await buildCaddyfileContents();
    expect(contents).not.toContain('/certs/');
    expect(contents).not.toContain('https://');
  });

  it('keeps standalone HTTP URLs on the explicitly configured port', async () => {
    const { publicUrl, buildCaddyfileContents } = await router({ routerBehindProxy: false, caddyTlsCertFile: '', caddyTlsKeyFile: '' });
    expect(publicUrl('app.example.com')).toBe('http://app.example.com:8910');
    expect(await buildCaddyfileContents()).not.toContain('header_up X-Forwarded-Proto https');
  });
});
