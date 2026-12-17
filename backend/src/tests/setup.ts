process.env.JWT_SECRET = 'switchyard-test-secret';
process.env.DOCKER_NETWORK = 'test-network';
process.env.ROUTER_DOMAIN = 'localhost';
process.env.ROUTER_HTTP_PORT = '8080';

jest.mock('../lib/caddyfile', () => ({
  ...jest.requireActual('../lib/caddyfile'),
  regenerateCaddyfile: jest.fn(async () => 'mocked'),
  routingStatus: jest.fn(() => 'ready'),
  applyTrafficChange: jest.fn(async (_: unknown, commit: () => void) => commit()),
}));

jest.mock('../lib/docker', () => ({
  ...jest.requireActual('../lib/docker'),
  getDockerContainerState: jest.fn(async () => 'running'),
  inspectDockerContainerHealth: jest.fn(async () => 'healthy'),
  resolveReleaseImage: jest.fn(async (image: string) => image + '@sha256:' + 'a'.repeat(64)),
  ensureDockerContainer: jest.fn(async () => undefined),
  ensureDockerComposeProject: jest.fn(async () => undefined),
}));
