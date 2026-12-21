import { hasComposeHealthcheck } from '../lib/composeHealth.js';

describe('Compose healthcheck UI detection', () => {
  it('detects an enabled check, including checks inherited through YAML aliases and merges', () => {
    expect(
      hasComposeHealthcheck('services:\n  app:\n    healthcheck:\n      test: [CMD, check]\n'),
    ).toBe(true);
    expect(
      hasComposeHealthcheck(
        'x-defaults: &defaults\n  healthcheck:\n    test: [CMD, check]\nservices:\n  app:\n    <<: *defaults\n',
      ),
    ).toBe(true);
  });
  it('ignores disabled checks, absent checks and incomplete YAML', () => {
    for (const source of [
      'services:\n  app:\n    image: example/app',
      'services:\n  app:\n    healthcheck:\n      disable: true\n      test: [CMD, check]',
      'services:\n  app:\n    healthcheck:\n      test: [NONE]',
      'services: [',
    ])
      expect(hasComposeHealthcheck(source)).toBe(false);
  });
});
