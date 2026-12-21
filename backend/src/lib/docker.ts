import { execFile } from 'child_process';
import { access, mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { promisify } from 'util';
import { spawn, type ChildProcessByStdio } from 'child_process';
import type { Readable } from 'stream';
import YAML from 'yaml';
import { materializeComposeEnvironment, literalComposeVariables } from './composeEnv.js';

const execFileAsync = promisify(execFile);

export type DockerRegistryAuth = {
  registry?: string;
  username: string;
  password: string;
};

export type DockerRunOptions = {
  name: string;
  image: string;
  hostPort?: number;
  containerPort: number;
  env?: Record<string, string>;
  network?: string;
  registryAuth?: DockerRegistryAuth;
  preparedImage?: boolean;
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
    if ((args[0] === 'stop' || args[0] === 'rm') &&
        error instanceof Error && /no such (container|object)/i.test(error.message)) {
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

export async function checkRuntimeRequirements(compose: boolean, network: string) {
  try {
    await execFileAsync('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 5000 });
    if (network) await execFileAsync('docker', ['network', 'inspect', network], { timeout: 5000 });
  } catch {
    throw new Error('Docker or the configured Docker network is unreachable.');
  }
  if (compose) await ensureComposePluginInstalled();
}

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
  env,
}: {
  projectName: string;
  composeYaml: string;
  env?: Record<string, string>;
}) => {
  const composeRoot = path.resolve(process.cwd(), '.switchyard', 'compose-projects');
  await mkdir(composeRoot, { recursive: true });
  const composePath = path.join(composeRoot, `${projectName}.compose.yml`);
  await writeFile(composePath, materializeComposeEnvironment(composeYaml, env), { encoding: 'utf8', mode: 0o600 });
  return composePath;
};

export const ensureComposeSourceFile = async ({
  composeFile,
  composeYaml,
  projectName,
  env,
}: Pick<DockerComposeOptions, 'composeFile' | 'composeYaml' | 'projectName' | 'env'>) => {
  if (composeYaml) {
    return ensureManagedComposeFile({ projectName, composeYaml, env });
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
  const resolvedComposeFile = await ensureComposeSourceFile({ composeFile, composeYaml, projectName, env });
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
                ...literalComposeVariables(env),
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

  await writeFile(overridePath, YAML.stringify(overrideDocument), { encoding: 'utf8', mode: 0o600 });
  return { overridePath, resolvedComposeFile };
};

export const removeDockerContainer = async (name: string) => {
  await runDockerCommand(['rm', '-f', name]);
};

export const stopDockerContainer = async (name: string) => {
  await runDockerCommand(['stop', name]);
};

export async function resolveReleaseImage(image: string, registryAuth?: DockerRegistryAuth) {
  if (image.startsWith('-')) throw new Error('Invalid image reference.');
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
  let downloaded = true;
  try {
    await execFileAsync('docker', ['pull', image]);
  } catch {
    downloaded = false;
    if (!/^[a-z0-9][a-z0-9_.-]*:[a-zA-Z0-9_.-]+$/.test(image)) {
      throw new Error(`Could not pull ${image}. Check the image tag and registry access.`);
    }
  }
  let info: { RepoDigests?: string[]; Id: string };
  try {
    const { stdout } = await execFileAsync('docker', ['image', 'inspect', '--format', '{{json .}}', image]);
    info = JSON.parse(stdout);
  } catch {
    throw new Error(`Image ${image} could not be resolved. Check that the tag exists.`);
  }
  if (!downloaded && info.RepoDigests?.length) throw new Error(`Could not refresh ${image} from its registry.`);
  if (image.includes('@sha256:')) return image;
  if (info.RepoDigests?.[0]) return info.RepoDigests[0];
  const localTag = `switchyard-local:${info.Id.replace(/^sha256:/, '')}`;
  await execFileAsync('docker', ['image', 'tag', info.Id, localTag]);
  return localTag;
}

export const buildDockerRunArgs = ({ name, image, hostPort, containerPort, env = {}, network }: DockerRunOptions): string[] => {
  if (!hostPort && !network) {
    throw new Error('Private containers require a shared Docker network.');
  }
  const args = ['run', '-d', '--name', name, '--restart', 'unless-stopped'];
  if (hostPort) args.push('-p', `${hostPort}:${containerPort}`);
  if (network) args.push('--network', network);
  args.push(...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]), image);
  return args;
};

export const ensureDockerContainer = async ({
  name,
  image,
  hostPort,
  containerPort,
  env = {},
  network,
  registryAuth,
  preparedImage = false,
}: DockerRunOptions) => {
  const resolvedImage = preparedImage || image.startsWith('switchyard-local:')
    ? image
    : await resolveReleaseImage(image, registryAuth);
  const args = buildDockerRunArgs({ name, image: resolvedImage, hostPort, containerPort, env, network });
  await removeDockerContainer(name).catch(() => undefined);
  await execFileAsync('docker', args).catch(() => {
    throw new Error('Docker could not start the container. Check the image and port configuration.');
  });
};

export const getDockerContainerState = async (
  name: string,
): Promise<'running' | 'stopped' | 'missing' | 'unknown'> => {
  try {
    const { stdout } = await execFileAsync('docker', ['inspect', '--format', '{{.State.Status}}', name]);
    const status = stdout.trim().toLowerCase();
    if (status === 'running') return 'running';
    return 'stopped';
  } catch (error) {
    return error instanceof Error && /no such (container|object)/i.test(error.message) ? 'missing' : 'unknown';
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
    '--wait',
    '--wait-timeout',
    '30',
    '--remove-orphans',
  ]).catch(() => { throw new Error('Docker Compose could not start the stack. Check its image, ports, and runtime configuration.'); });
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
