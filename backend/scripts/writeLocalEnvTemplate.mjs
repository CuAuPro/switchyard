import { existsSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(backendRoot, '..');
const rootEnvPath = path.join(repoRoot, '.env');
const backendEnvPath = path.join(backendRoot, '.env');

const force = process.argv.includes('--force');

const parseEnvFile = (raw) => {
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex <= 0) continue;
    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    values[key] = value;
  }
  return values;
};

const rootEnv = existsSync(rootEnvPath) ? parseEnvFile(readFileSync(rootEnvPath, 'utf8')) : {};
const currentEnv = process.env;
const pick = (key, fallback) => currentEnv[key] ?? rootEnv[key] ?? fallback;

const lines = [
  `DATABASE_URL=${pick('DATABASE_URL', 'file:./switchyard.db')}`,
  `JWT_SECRET=${pick('JWT_SECRET', 'dev-secret-change-me')}`,
  `JWT_EXPIRES_IN=${pick('JWT_EXPIRES_IN', '1h')}`,
  `ROUTER_DOMAIN=${pick('ROUTER_DOMAIN', 'switchyard.localhost')}`,
  `ROUTER_CONSOLE_SUBDOMAIN=${pick('ROUTER_CONSOLE_SUBDOMAIN', 'console')}`,
  'CONSOLE_TARGET_ORIGIN=http://host.docker.internal:4200',
  'CADDY_ADMIN_URL=http://localhost:2019',
  `CADDY_TLS_CERT_FILE=${pick('CADDY_TLS_CERT_FILE', '')}`,
  `CADDY_TLS_KEY_FILE=${pick('CADDY_TLS_KEY_FILE', '')}`,
  'ROUTER_TARGET_HOST=http://localhost',
  `DOCKER_AUTOSTART=${pick('DOCKER_AUTOSTART', 'true')}`,
  `DOCKER_NETWORK=${pick('DOCKER_NETWORK', 'switchyard-net')}`,
  `HEALTH_CHECK_INTERVAL_MS=${pick('HEALTH_CHECK_INTERVAL_MS', '30000')}`,
  'HEALTH_USE_CONTAINER_TARGETS=false',
  `PORT_RANGE_START=${pick('PORT_RANGE_START', '4100')}`,
  `PORT_RANGE_END=${pick('PORT_RANGE_END', '4700')}`,
];

if (existsSync(backendEnvPath) && !force) {
  console.error(`Refusing to overwrite ${backendEnvPath}. Re-run with --force to replace it.`);
  process.exit(1);
}

writeFileSync(backendEnvPath, `${lines.join('\n')}\n`, 'utf8');
console.log(`Wrote ${backendEnvPath}`);
