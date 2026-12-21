describe('HTTPS routing by default', () => {
  it('omits HTTP listeners and generates HTTPS links when no HTTP port is set', async () => {
    jest.resetModules();
    await jest.isolateModulesAsync(async () => {
      const { env } = jest.requireMock('../config/env');
      env.routerHttpPort = undefined;
      jest.doMock('../db/services', () => ({ listServicesWithEnvironments: () => [] }));
      const { publicUrl, buildCaddyfileContents } = jest.requireActual('../lib/caddyfile');
      expect(publicUrl('console.example.com')).toBe('https://console.example.com');
      const contents = await buildCaddyfileContents();
      expect(contents).toContain('auto_https disable_redirects');
      expect(contents).toContain('https://console.localhost');
      expect(contents).not.toContain('http://console.localhost');
      expect(contents).not.toMatch(/^:80 \{/m);
    });
  });
});
