import { execFile } from 'child_process';
import { access, mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { promisify } from 'util';
import { spawn, type ChildProcessByStdio } from 'child_process';
import type { Readable } from 'stream';
import YAML from 'yaml';

const execFileAsync = promisify(execFile);

export type DockerRegistryAuth = {
  registry?: string;
  username: string;
  password: string;
};

export type DockerRunOptions = {
  name: string;
  image: string;
  hostPort: number;
  containerPort: number;
  env?: Record<string, string>;
  network?: string;
  registryAuth?: DockerRegistryAuth;
};

export type DockerComposeOptions = {
  composeFile?: string;
  composeYaml?: string;
  projectName: string;
  containerName: string;
  routes: Array<{
    serviceName: string;
    port: number;
    alias: string;
  }>;
  env?: Record<string, string>;
  network?: string;
};

const runDockerCommand = async (args: string[]) => {
  await execFileAsync('docker', args).catch((error) => {
    // Ignore non-zero exit for stop/rm commands when containers do not exist.
    if (args[0] === 'stop' || (args[0] === 'rm' && args.includes('-f'))) {
      return;
    }
    throw error;
  });
};

const ensureComposePluginInstalled = async () => {
  try {
    await execFileAsync('docker', ['compose', 'version']);
  } catch {
    throw new Error(
      'docker compose plugin is not installed on the host. Install Docker Compose v2 on the host and retry.',
    );
  }
};

const resolveComposeFile = async (composeFile: string) => {
  const resolved = path.resolve(composeFile);
  try {
    await access(resolved);
    return resolved;
  } catch {
    throw new Error(
      `Compose file not found at ${resolved}. If backend runs in Docker, mount the compose project path into the backend container first.`,
    );
  }
};

const ensureManagedComposeFile = async ({
  projectName,
  composeYaml,
}: {
  projectName: string;
  composeYaml: string;
}) => {
  const composeRoot = path.resolve(process.cwd(), '.switchyard', 'compose-projects');
  await mkdir(composeRoot, { recursive: true });
  const composePath = path.join(composeRoot, `${projectName}.compose.yml`);
  await writeFile(composePath, composeYaml, 'utf8');
  return composePath;
};

export const ensureComposeSourceFile = async ({
  composeFile,
  composeYaml,
  projectName,
}: Pick<DockerComposeOptions, 'composeFile' | 'composeYaml' | 'projectName'>) => {
  if (composeYaml) {
    return ensureManagedComposeFile({ projectName, composeYaml });
  }
  if (composeFile) {
    return resolveComposeFile(composeFile);
  }
  throw new Error('Compose source is missing. Provide docker-compose.yaml content and retry.');
};

export type DockerLogStreamOptions = {
  runtimeKind: 'docker' | 'docker-compose';
  containerName: string;
  composeFile?: string;
  composeYaml?: string;
  composeProjectName?: string;
  tail: number;
  follow?: boolean;
};

export type DockerLogStream = {
  child: ChildProcessByStdio<null, Readable, Readable>;
  stop: () => void;
};

/** Starts a read-only Docker log command. The caller owns the process lifetime. */
export const startDockerLogStream = async (options: DockerLogStreamOptions): Promise<DockerLogStream> => {
  let args: string[];
  if (options.runtimeKind === 'docker-compose') {
    if (!options.composeProjectName) {
      throw new Error('Compose project name is missing for this environment.');
    }
    const composeFile = await ensureComposeSourceFile({
      composeFile: options.composeFile,
      composeYaml: options.composeYaml,
      projectName: options.composeProjectName,
    });
    args = ['compose', '-f', composeFile, '-p', options.composeProjectName, 'logs', '--timestamps', '--tail', `${options.tail}`];
    if (options.follow !== false) args.push('--follow');
    args.push('--no-color');
  } else {
    args = ['logs', '--timestamps', '--tail', `${options.tail}`];
    if (options.follow !== false) args.push('--follow');
    args.push(options.containerName);
  }

  const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    child,
    stop: () => {
      if (!child.killed) child.kill();
    },
  };
};

const ensureComposeOverrideFile = async ({
  composeFile,
  composeYaml,
  projectName,
  containerName,
  routes,
  env,
  network,
}: DockerComposeOptions) => {
  const resolvedComposeFile = await ensureComposeSourceFile({ composeFile, composeYaml, projectName });
  const overrideRoot = path.resolve(process.cwd(), '.switchyard', 'compose-overrides');
  await mkdir(overrideRoot, { recursive: true });
  const overridePath = path.join(overrideRoot, `${projectName}.override.yml`);
  const [primaryRoute] = routes;
  const overrideServices = Object.fromEntries(
    routes.map((route) => [
      route.serviceName,
      {
        container_name: primaryRoute?.serviceName === route.serviceName ? containerName : undefined,
        environment:
          env && Object.keys(env).length > 0
            ? {
                ...env,
                PORT: `${route.port}`,
                APP_PORT: `${route.port}`,
              }
            : {
                PORT: `${route.port}`,
                APP_PORT: `${route.port}`,
              },
        networks: network
          ? {
              default: {},
              switchyard_external: {
                aliases: [route.alias],
              },
            }
          : undefined,
      },
    ]),
  );
  const overrideDocument = {
    services: overrideServices,
    networks: network
      ? {
          switchyard_external: {
            external: true,
            name: network,
          },
        }
      : undefined,
  };

  await writeFile(overridePath, YAML.stringify(overrideDocument), 'utf8');
  return { overridePath, resolvedComposeFile };
};

export const removeDockerContainer = async (name: string) => {
  await runDockerCommand(['rm', '-f', name]);
};

export const stopDockerContainer = async (name: string) => {
  await runDockerCommand(['stop', name]);
};

export const ensureDockerContainer = async ({
  name,
  image,
  hostPort,
  containerPort,
  env = {},
  network,
  registryAuth,
}: DockerRunOptions) => {
  if (registryAuth?.username && registryAuth?.password) {
    const args = ['login'];
    if (registryAuth.registry) args.push(registryAuth.registry);
    args.push('-u', registryAuth.username, '--password-stdin');
    await new Promise<void>((resolve, reject) => {
      const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) {
          resolve();
          return;
        }
        reject(new Error(stderr.trim() || `docker login failed with exit code ${code}`));
      });
      child.stdin.write(registryAuth.password);
      child.stdin.end();
    });
  }
  // Always pull first so mutable tags like "latest" refresh before container recreation.
  await execFileAsync('docker', ['pull', image]);
  await removeDockerContainer(name).catch(() => undefined);

  const envArgs = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);

  const args = ['run', '-d', '--name', name, '--restart', 'unless-stopped', '-p', `${hostPort}:${containerPort}`];
  if (network) {
    args.push('--network', network);
  }
  args.push(...envArgs, image);
  await execFileAsync('docker', args);
};

export const getDockerContainerState = async (
  name: string,
): Promise<'running' | 'stopped' | 'missing'> => {
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '--format', '{{.State.Status}}', name]);
    const status = stdout.trim().toLowerCase();
    if (status === 'running') return 'running';
    return 'stopped';
  } catch {
    return 'missing';
  }
};

export const inspectDockerContainerHealth = async (
  name: string,
): Promise<'healthy' | 'unhealthy' | 'starting' | 'no-healthcheck' | 'missing'> => {
  try {
    const { stdout } = await execFileAsync('docker', [
      'inspect',
      '--format',
      '{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}',
      name,
    ]);
    const status = stdout.trim().toLowerCase();
    if (status === 'healthy' || status === 'unhealthy' || status === 'starting') {
      return status;
    }
    if (status === 'no-healthcheck') {
      return 'no-healthcheck';
    }
    return 'missing';
  } catch {
    return 'missing';
  }
};

export const ensureDockerComposeProject = async (options: DockerComposeOptions) => {
  await ensureComposePluginInstalled();
  const { overridePath, resolvedComposeFile } = await ensureComposeOverrideFile(options);
  await execFileAsync('docker', [
    'compose',
    '-f',
    resolvedComposeFile,
    '-f',
    overridePath,
    '-p',
    options.projectName,
    'up',
    '-d',
  ]);
};

export const stopDockerComposeProject = async (
  options: Pick<DockerComposeOptions, 'composeFile' | 'composeYaml' | 'projectName'>,
) => {
  await ensureComposePluginInstalled();
  const resolvedComposeFile = await ensureComposeSourceFile(options);
  await execFileAsync('docker', ['compose', '-f', resolvedComposeFile, '-p', options.projectName, 'stop']).catch(
    () => undefined,
  );
};

export const removeDockerComposeProject = async (
  options: Pick<DockerComposeOptions, 'composeFile' | 'composeYaml' | 'projectName'>,
) => {
  await ensureComposePluginInstalled();
  const resolvedComposeFile = await ensureComposeSourceFile(options);
  await execFileAsync('docker', ['compose', '-f', resolvedComposeFile, '-p', options.projectName, 'down']).catch(
    () => undefined,
  );
};
