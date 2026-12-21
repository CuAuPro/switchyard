process.env.JWT_SECRET = 'switchyard-test-secret';
process.env.DOCKER_NETWORK = 'test-network';
process.env.ROUTER_CONSOLE_HOST = 'console.localhost';
process.env.ROUTER_HTTP_PORT = '8080';

// Runtime tests use synthetic configuration, never the developer's root .env.
jest.mock('../config/env', () => ({
  env: {
    port: 4201,
    jwtSecret: 'switchyard-test-secret',
    jwtExpiresIn: '1h',
    healthCheckIntervalMs: 30000,
    caddyAdminUrl: 'http://router.invalid:2019',
    caddyTlsCertFile: '',
    caddyTlsKeyFile: '',
    dockerNetwork: 'test-network',
    routerTargetHost: 'http://localhost',
    routerHttpPort: 8080,
    routerBehindProxy: false,
    healthUseContainerTargets: true,
    portRangeStart: 4100,
    portRangeEnd: 4700,
    consoleHost: 'console.localhost',
    consoleTargetOrigin: 'http://frontend:80',
    consoleApiTargetOrigin: 'http://backend:4201',
  },
}));

jest.mock('../lib/caddyfile', () => ({
  ...jest.requireActual('../lib/caddyfile'),
  applyHostnameChange: jest.fn(async (_id: string, _host: string, commit: () => void) => commit()),
  regenerateCaddyfile: jest.fn(async () => 'mocked'),
  routingStatus: jest.fn(() => 'ready'),
  applyTrafficChange: jest.fn(async (_: unknown, commit: () => void) => commit()),
}));

jest.mock('../lib/docker', () => ({
  ...jest.requireActual('../lib/docker'),
  getDockerContainerState: jest.fn(async () => 'running'),
  inspectDockerContainerHealth: jest.fn(async () => 'healthy'),
  resolveReleaseImage: jest.fn(async (image: string) => image + '@sha256:' + 'a'.repeat(64)),
  stopDockerContainer: jest.fn(async () => undefined),
  removeDockerContainer: jest.fn(async () => undefined),
  stopDockerComposeProject: jest.fn(async () => undefined),
  removeDockerComposeProject: jest.fn(async () => undefined),
  ensureDockerContainer: jest.fn(async () => undefined),
  ensureDockerComposeProject: jest.fn(async () => undefined),
}));
