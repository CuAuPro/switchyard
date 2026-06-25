import { access } from 'fs/promises';
import path from 'path';
import { spawn } from 'child_process';

import { env } from '../config/env.js';
import { regenerateCaddyfile } from '../lib/caddyfile.js';
import { disconnectPrisma } from '../lib/prisma.js';
import { getSetupStatus } from '../services/setup.js';

const resolvePrismaExecutable = () =>
  path.resolve(
    process.cwd(),
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
  );

const runCommand = async (command: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} ${args.join(' ')} exited with code ${code ?? 'unknown'}`));
    });
  });

const runPrismaMigrations = async () => {
  const prismaExecutable = resolvePrismaExecutable();
  await access(prismaExecutable);
  console.log(`[BOOTSTRAP] Running Prisma migrations with ${prismaExecutable}`);
  await runCommand(prismaExecutable, ['migrate', 'deploy']);
};

const synchronizeRouter = async () => {
  if (!env.caddyAdminUrl.trim()) {
    console.log('[BOOTSTRAP] Skipping router sync because CADDY_ADMIN_URL is not set');
    return;
  }

  const adminBaseUrl = env.caddyAdminUrl.replace(/\/$/, '');
  try {
    const response = await fetch(`${adminBaseUrl}/config/`, { method: 'GET' });
    if (!response.ok) {
      console.warn(`[BOOTSTRAP] Skipping router sync because Caddy admin health check returned ${response.status}`);
      return;
    }
  } catch (error) {
    console.warn(`[BOOTSTRAP] Skipping router sync because Caddy admin is unreachable at ${adminBaseUrl}`);
    console.warn(error);
    return;
  }

  try {
    await regenerateCaddyfile();
    console.log('[BOOTSTRAP] Router synchronized');
  } catch (error) {
    console.warn('[BOOTSTRAP] Router sync failed');
    console.warn(error);
  }
};

const bootstrap = async () => {
  await runPrismaMigrations();

  const setupStatus = await getSetupStatus();
  if (setupStatus.initialized) {
    console.log('[BOOTSTRAP] Initial setup already completed');
  } else {
    console.log('[BOOTSTRAP] Initial setup required: create the first admin account in the UI');
  }

  await synchronizeRouter();
};

bootstrap()
  .catch((error) => {
    console.error('[BOOTSTRAP] Failed to initialize Switchyard');
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await disconnectPrisma();
  });
