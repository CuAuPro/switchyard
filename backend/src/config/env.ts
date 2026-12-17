import dotenv from 'dotenv';
import { existsSync } from 'fs';
import path from 'path';

const cwdEnvPath = path.resolve(process.cwd(), '.env');
const rootEnvPath = path.resolve(process.cwd(), '..', '.env');

if (existsSync(cwdEnvPath)) {
  dotenv.config({ path: cwdEnvPath });
} else if (existsSync(rootEnvPath)) {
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

const routerContainerDefault = Boolean(process.env.DOCKER_NETWORK && process.env.DOCKER_NETWORK.length > 0);
const healthUseContainerTargets = parseBoolean(
  process.env.HEALTH_USE_CONTAINER_TARGETS,
  routerContainerDefault,
);

export const env = {
  port: 4201,
  jwtSecret: requiredJwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '1h',
  healthCheckIntervalMs: Number(process.env.HEALTH_CHECK_INTERVAL_MS ?? 30000),
  caddyAdminUrl: process.env.CADDY_ADMIN_URL ?? '',
  caddyTlsCertFile: process.env.CADDY_TLS_CERT_FILE?.trim() ?? '',
  caddyTlsKeyFile: process.env.CADDY_TLS_KEY_FILE?.trim() ?? '',
  dockerNetwork: process.env.DOCKER_NETWORK ?? '',
  routerTargetHost: (process.env.ROUTER_TARGET_HOST ?? 'http://localhost').replace(/\/$/, ''),
  routerDomain: (process.env.ROUTER_DOMAIN ?? 'localhost').replace(/^\./, ''),
  routerHttpPort: Number(process.env.ROUTER_HTTP_PORT ?? (process.env.ROUTER_DOMAIN && process.env.ROUTER_DOMAIN !== 'localhost' ? 80 : 8080)),
  healthUseContainerTargets,
  portRangeStart: Number(process.env.PORT_RANGE_START ?? 4100),
  portRangeEnd: Number(process.env.PORT_RANGE_END ?? 4700),
  consoleSubdomain: (process.env.ROUTER_CONSOLE_SUBDOMAIN ?? 'console').trim(),
  consoleTargetOrigin: (process.env.CONSOLE_TARGET_ORIGIN ?? 'http://frontend:80').replace(/\/$/, ''),
  consoleApiTargetOrigin: (process.env.CONSOLE_API_TARGET_ORIGIN ?? 'http://backend:4201').replace(/\/$/, ''),
};

export type Role = 'viewer' | 'operator' | 'admin';
