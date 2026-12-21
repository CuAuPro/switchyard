import dotenv from 'dotenv';
import { normalizeHostname } from '../lib/hostnames.js';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Repository builds live in backend/src or backend/dist; the Docker image
// places the backend directly in /app. Neither layout uses backend/.env.
const applicationRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rootEnvPath = path.join(
  path.basename(applicationRoot) === 'backend' ? path.dirname(applicationRoot) : applicationRoot,
  '.env',
);
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const requiredJwtSecret = process.env.JWT_SECRET?.trim();
if (!requiredJwtSecret) {
  throw new Error('JWT_SECRET must be set in the environment before starting Switchyard.');
}

const parseBoolean = (value: string | undefined, fallback: boolean) => {
  if (typeof value === 'string') {
    return value.toLowerCase() === 'true';
  }
  return fallback;
};

const consoleHost = process.env.ROUTER_CONSOLE_HOST?.trim();
if (!consoleHost) throw new Error('ROUTER_CONSOLE_HOST must be set to the complete console hostname.');
const normalizedConsoleHost = normalizeHostname(consoleHost);

const dockerNetwork = process.env.DOCKER_NETWORK?.trim() || 'switchyard-net';
const healthUseContainerTargets = parseBoolean(
  process.env.HEALTH_USE_CONTAINER_TARGETS,
  Boolean(dockerNetwork),
);

export const env = {
  port: 4201,
  jwtSecret: requiredJwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '1h',
  healthCheckIntervalMs: Number(process.env.HEALTH_CHECK_INTERVAL_MS ?? 30000),
  caddyAdminUrl: process.env.CADDY_ADMIN_URL ?? 'http://caddy:2019',
  caddyTlsCertFile: process.env.CADDY_TLS_CERT_FILE?.trim() ?? '',
  caddyTlsKeyFile: process.env.CADDY_TLS_KEY_FILE?.trim() ?? '',
  dockerNetwork,
  routerTargetHost: (process.env.ROUTER_TARGET_HOST ?? 'http://localhost').replace(/\/$/, ''),
  routerBehindProxy: parseBoolean(process.env.ROUTER_BEHIND_PROXY, false),
  routerHttpPort: process.env.ROUTER_HTTP_PORT?.trim() ? Number(process.env.ROUTER_HTTP_PORT) : undefined,
  healthUseContainerTargets,
  portRangeStart: Number(process.env.PORT_RANGE_START ?? 4100),
  portRangeEnd: Number(process.env.PORT_RANGE_END ?? 4700),
  consoleHost: normalizedConsoleHost,
  consoleTargetOrigin: (process.env.CONSOLE_TARGET_ORIGIN ?? 'http://switchyard:4201').replace(/\/$/, ''),
  consoleApiTargetOrigin: (process.env.CONSOLE_API_TARGET_ORIGIN ?? 'http://switchyard:4201').replace(/\/$/, ''),
};

export type Role = 'viewer' | 'operator' | 'admin';
