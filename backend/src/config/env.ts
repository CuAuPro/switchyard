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

const parseBoolean = (value: string | undefined, fallback: boolean) => {
  if (typeof value === 'string') {
    return value.toLowerCase() === 'true';
  }
  return fallback;
};

const isContainerRuntime = existsSync('/.dockerenv');
const resolveLocalOverride = (key: string) => {
  if (isContainerRuntime) {
    return process.env[key];
  }
  return process.env[`${key}_LOCAL`] ?? process.env[key];
};

const routerContainerDefault = Boolean(process.env.DOCKER_NETWORK && process.env.DOCKER_NETWORK.length > 0);
const healthUseContainerTargets = parseBoolean(
  process.env.HEALTH_USE_CONTAINER_TARGETS,
  routerContainerDefault,
);

export const env = {
  port: 4201,
  databaseUrl: resolveLocalOverride('DATABASE_URL') ?? 'file:./switchyard.db',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '1h',
  healthCheckIntervalMs: Number(process.env.HEALTH_CHECK_INTERVAL_MS ?? 30000),
  caddyAdminUrl: resolveLocalOverride('CADDY_ADMIN_URL') ?? '',
  caddyTlsCertFile: process.env.CADDY_TLS_CERT_FILE?.trim() ?? '',
  caddyTlsKeyFile: process.env.CADDY_TLS_KEY_FILE?.trim() ?? '',
  dockerAutostart: parseBoolean(process.env.DOCKER_AUTOSTART, true),
  dockerNetwork: process.env.DOCKER_NETWORK ?? '',
  routerTargetHost: (resolveLocalOverride('ROUTER_TARGET_HOST') ?? 'http://localhost').replace(/\/$/, ''),
  routerDomain: (process.env.ROUTER_DOMAIN ?? 'switchyard.localhost').replace(/^\./, ''),
  healthUseContainerTargets,
  portRangeStart: Number(process.env.PORT_RANGE_START ?? 4100),
  portRangeEnd: Number(process.env.PORT_RANGE_END ?? 4700),
  consoleSubdomain: (process.env.ROUTER_CONSOLE_SUBDOMAIN ?? 'console').trim(),
  consoleTargetOrigin: (resolveLocalOverride('CONSOLE_TARGET_ORIGIN') ?? 'http://frontend:80').replace(/\/$/, ''),
};

export type Role = 'viewer' | 'operator' | 'admin';
