import { Request, Response } from 'express';

import { AuthenticatedRequest } from '../middleware/auth.js';
import { checkRuntimeRequirements, startDockerLogStream } from '../lib/docker.js';
import { env } from '../config/env.js';
import { parseEnvironmentMetadata } from '../lib/environmentMetadata.js';
import { findService } from '../db/services.js';
import { HttpError } from '../middleware/errorHandler.js';
import {
  deleteService,
  deployVersion,
  retryDeployment,
  listServices,
  getServiceDetails,
  getSlotReleaseSource,
  previewService,
  removeEnvironment,
  registerService,
  startEnvironment,
  stopEnvironment,
  switchEnvironment,
  updateServiceConfig,
} from '../services/serviceRegistry.js';
import { createServiceSchema, deploySchema, switchSchema, stopEnvironmentSchema, updateServiceSchema } from '../utils/validators.js';

const ensureServiceId = (value: string | string[] | undefined) => {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'Invalid service id');
  }
  return value;
};

const ensureLabel = (value: string | string[] | undefined) => {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'Invalid environment label');
  }
  return value;
};

export const postService = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = createServiceSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.message);
  }
  const service = await registerService(parsed.data, req.user!);
  res.status(201).json(service);
};

export const getServices = async (_req: Request, res: Response) => {
  const services = await listServices();
  res.json(services);
};

export const getService = async (req: Request, res: Response) => {
  res.json(await getServiceDetails(ensureServiceId(req.params.serviceId)));
};

export const getReleaseSource = (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getSlotReleaseSource(ensureServiceId(req.params.serviceId), ensureLabel(req.params.label), req.user!));
};

export const preflightService = async (req: Request, res: Response) => {
  const parsed = createServiceSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid app configuration.');
  const preview = previewService(parsed.data);
  try {
    await checkRuntimeRequirements(parsed.data.environments.some((slot) => slot.runtimeKind === 'docker-compose'), env.dockerNetwork);
  } catch (error) {
    throw new HttpError(503, error instanceof Error ? error.message : 'Workload runtime unavailable.');
  }
  res.json(preview);
};

export const deploy = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = deploySchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.message);
  }
  const serviceId = ensureServiceId(req.params.serviceId);
  const deployment = await deployVersion({ ...parsed.data, serviceId }, req.user!);
  res.status(202).json(deployment);
};

export const retryRelease = async (req: AuthenticatedRequest, res: Response) => {
  res.status(202).json(await retryDeployment(ensureServiceId(req.params.serviceId), req.user!));
};

export const switchEnv = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = switchSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.message);
  }
  const serviceId = ensureServiceId(req.params.serviceId);
  const updated = await switchEnvironment({ ...parsed.data, serviceId, initiatedBy: req.user?.id }, req.user!);
  res.json(updated);
};

export const patchService = async (req: AuthenticatedRequest, res: Response) => {
  const parsed = updateServiceSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.message);
  }
  const serviceId = ensureServiceId(req.params.serviceId);
  const service = await updateServiceConfig({ ...parsed.data, serviceId }, req.user!);
  res.json(service);
};

export const startEnv = async (req: AuthenticatedRequest, res: Response) => {
  const serviceId = ensureServiceId(req.params.serviceId);
  const label = ensureLabel(req.params.label);
  const service = await startEnvironment({ serviceId, environmentLabel: label }, req.user!);
  res.json(service);
};

export const stopEnv = async (req: AuthenticatedRequest, res: Response) => {
  const serviceId = ensureServiceId(req.params.serviceId);
  const label = ensureLabel(req.params.label);
  const parsed = stopEnvironmentSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'Invalid production-stop confirmation.');
  const service = await stopEnvironment({ serviceId, environmentLabel: label, ...parsed.data }, req.user!);
  res.json(service);
};

const LOG_TAILS = new Set([100, 500, 1000]);

type LogRecord = {
  timestamp: string;
  slot: string;
  app: string;
  message: string;
  source?: 'stdout' | 'system';
  error?: boolean;
};

const toUtcTimestamp = (value: string) => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? new Date().toISOString() : new Date(parsed).toISOString();
};

const parseLogLine = (line: string, slot: string, defaultApp: string): LogRecord => {
  let app = defaultApp;
  let content = line;
  const composePrefix = /^([^|]+?)\s+\|\s+(.*)$/.exec(content);
  if (composePrefix) {
    app = composePrefix[1].trim();
    content = composePrefix[2];
  }
  const timestampPrefix = /^(\d{4}-\d{2}-\d{2}T[^\s]+)\s?(.*)$/.exec(content);
  return {
    timestamp: timestampPrefix ? toUtcTimestamp(timestampPrefix[1]) : new Date().toISOString(),
    slot,
    app,
    message: timestampPrefix ? timestampPrefix[2] : content,
    source: 'stdout',
  };
};

export const streamEnvLogs = async (req: AuthenticatedRequest, res: Response) => {
  const serviceId = ensureServiceId(req.params.serviceId);
  const label = ensureLabel(req.params.label);
  const tail = Number(req.query.tail ?? 100);
  const follow = req.query.follow !== 'false';
  if (!Number.isInteger(tail) || !LOG_TAILS.has(tail)) {
    throw new HttpError(400, 'tail must be one of: 100, 500, 1000');
  }
  const service = findService(serviceId);
  if (!service) throw new HttpError(404, 'Service not found');
  const environment = service.environments.find((candidate) => candidate.label === label);
  if (!environment) throw new HttpError(404, 'Environment not found');

  const metadata = parseEnvironmentMetadata(environment.metadata);
  const runtimeKind = metadata.runtimeKind ?? 'docker';
  const containerName = metadata.containerName;
  if (!containerName) throw new HttpError(409, `Environment ${label} does not have a managed container`);
  if (runtimeKind === 'docker-compose' && !metadata.composeProjectName) {
    throw new HttpError(409, `Environment ${label} is missing compose settings`);
  }

  const stream = await startDockerLogStream({ runtimeKind, containerName, composeFile: metadata.composeFile, composeYaml: metadata.composeYaml, composeProjectName: metadata.composeProjectName, tail, follow });
  let closed = false;
  let stdoutBuffer = '';
  let stderr = '';
  const write = (record: LogRecord) => {
    if (!closed) res.write(`${JSON.stringify(record)}\n`);
  };
  const flushLines = (flush = false) => {
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = flush ? '' : (lines.pop() ?? '');
    for (const line of lines) if (line.length > 0) write(parseLogLine(line, label, containerName));
  };

  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  stream.child.stdout.on('data', (chunk: Buffer) => {
    stdoutBuffer += chunk.toString('utf8');
    flushLines();
  });
  stream.child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  stream.child.on('error', (error) => {
    write({ timestamp: new Date().toISOString(), slot: label, app: containerName, message: error.message, source: 'system', error: true });
    res.end();
  });
  stream.child.on('close', (code) => {
    flushLines(true);
    if (!closed && code && code !== 0) write({ timestamp: new Date().toISOString(), slot: label, app: containerName, message: stderr.trim() || `Docker logs exited with code ${code}`, source: 'system', error: true });
    if (!closed) res.end();
  });
  res.on('close', () => {
    closed = true;
    stream.stop();
  });
};

export const removeEnv = async (req: AuthenticatedRequest, res: Response) => {
  const serviceId = ensureServiceId(req.params.serviceId);
  const label = ensureLabel(req.params.label);
  const service = await removeEnvironment({ serviceId, environmentLabel: label }, req.user!);
  res.json(service);
};

export const removeService = async (req: AuthenticatedRequest, res: Response) => {
  const serviceId = ensureServiceId(req.params.serviceId);
  const result = await deleteService(serviceId, req.user!);
  res.json(result);
};
