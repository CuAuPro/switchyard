import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { endpointHostname, hostnameFamily, prefixedHostname } from './hostnames.js';
import { HttpError } from '../middleware/errorHandler.js';
import { setTimeout as delay } from 'node:timers/promises';

import { env } from '../config/env.js';
import { parseEnvironmentMetadata } from './environmentMetadata.js';
import type { JsonValue, ServiceWithEnvironments } from '../db/models.js';
import { listServicesWithEnvironments } from '../db/services.js';

const SLOT_A_LABEL = 'slot-a';
const SLOT_B_LABEL = 'slot-b';
const hasCustomTls = !env.routerBehindProxy && Boolean(env.caddyTlsCertFile && env.caddyTlsKeyFile);
const useHttps = !env.routerBehindProxy && (hasCustomTls || !env.routerHttpPort);
const useHttp = env.routerBehindProxy || Boolean(env.routerHttpPort);
// The outer proxy terminates public HTTPS; Caddy receives internal HTTP.
const forwardedHeaders = env.routerBehindProxy
  ? '    header_up X-Forwarded-Proto https\n    header_up X-Forwarded-Port 443\n'
  : '';
const tlsDirective = hasCustomTls ? `  tls ${env.caddyTlsCertFile} ${env.caddyTlsKeyFile}\n` : '';

const resolveProxyTarget = (environment: {
  targetUrl: string;
  metadata: JsonValue | null;
}) => {
  const meta = parseEnvironmentMetadata(environment.metadata);
  if (env.dockerNetwork && meta.containerName && meta.appPort) {
    return `http://${meta.containerName}:${meta.appPort}`;
  }
  if (!env.dockerNetwork && meta.hostPort) {
    return `${env.routerTargetHost}:${meta.hostPort}`;
  }
  return environment.targetUrl;
};

const buildHostBlock = (
  host: string,
  environment: { label: string; targetUrl: string; metadata: JsonValue | null },
  proxyTargetOverride?: string,
) => {
  const siteLabel = host.startsWith('http://') || host.startsWith('https://') ? host : useHttps ? `https://${host}` : `http://${host}`;
  const proxyTarget = proxyTargetOverride ?? resolveProxyTarget(environment);
  return `${siteLabel} {
  encode gzip
${tlsDirective}  reverse_proxy ${proxyTarget} {
    header_up X-Switchyard-Env ${environment.label}
${forwardedHeaders}  }
}
`;
};

const buildGlobalBlock = () => {
  let adminAddress = ':2019';
  if (env.caddyAdminUrl) {
    try {
      const parsed = new URL(env.caddyAdminUrl);
      adminAddress = parsed.port ? `:${parsed.port}` : adminAddress;
    } catch {
      // ignore parse errors and keep default
    }
  }
  return `{
  admin ${adminAddress}
${useHttps ? (env.routerHttpPort ? '' : '  auto_https disable_redirects\n') : '  auto_https off\n'}
}
`;
};

type Slot = ServiceWithEnvironments['environments'][number];
export type PublicRoute = { name: string; kind: 'live' | 'preview' | 'slot'; slot: string; host: string; url: string };

export const publicUrl = (host: string) => {
  const publicHttps = env.routerBehindProxy || useHttps;
  const scheme = publicHttps ? 'https' : 'http';
  const port = publicHttps ? 443 : env.routerHttpPort;
  return `${scheme}://${host}${port && port !== (publicHttps ? 443 : 80) ? `:${port}` : ''}`;
};

function slotRoutes(appName: string, hostname: string, slot: Slot, kind: PublicRoute['kind']) {
  const meta = parseEnvironmentMetadata(slot.metadata);
  const routes = meta.composeRoutes ?? [];
  const endpoints = routes.length
    ? routes.map((route) => ({ name: route.serviceName, target: `http://${route.alias}:${route.port}` }))
    : [{ name: appName, target: resolveProxyTarget(slot) }];
  return endpoints.map(({ name, target }) => {
    const hostBase = endpointHostname(hostname, endpoints.length > 1 ? name : undefined);
    const prefix = kind === 'preview' ? 'staging-' : kind === 'slot' ? `${slot.label}-` : '';
    const host = prefixedHostname(hostBase, prefix);
    const route: PublicRoute = { name, kind, slot: slot.label, host, url: publicUrl(host) };
    return { route, target, slot };
  });
}

function applicationRoutes(service: ServiceWithEnvironments, activeId = service.activeTrafficId) {
  if (!service.hostname) return [];
  const live = service.environments.find((slot) => slot.id === activeId);
  const preview = service.environments.find((slot) => slot.id !== activeId && slot.revision)
    ?? service.environments.find((slot) => slot.id !== activeId);
  return [
    ...(live ? slotRoutes(service.name, service.hostname, live, 'live') : []),
    ...(preview ? slotRoutes(service.name, service.hostname, preview, 'preview') : []),
    ...service.environments.flatMap((slot) => slotRoutes(service.name, service.hostname!, slot, 'slot')),
  ];
}

export const publicRoutes = (service: ServiceWithEnvironments) =>
  applicationRoutes(service).map(({ route }) => route);

type RoutingService = Pick<ServiceWithEnvironments, 'id' | 'name' | 'hostname'> & { environments: Array<{ metadata: JsonValue }> };

export function assertRoutingHostnames(services: RoutingService[]) {
  const owners = new Map<string, string>([[env.consoleHost, 'the console']]);
  for (const service of services) {
    if (!service.hostname) continue;
    const hosts = new Set<string>();
    try {
      hostnameFamily(service.hostname).forEach(host => hosts.add(host));
      for (const slot of service.environments) {
        const endpoints = parseEnvironmentMetadata(slot.metadata).composeRoutes ?? [];
        if (endpoints.length > 1) {
          const slotHosts = endpoints.map(endpoint => endpointHostname(service.hostname!, endpoint.serviceName));
          if (new Set(slotHosts).size !== slotHosts.length) throw new Error('Compose services must have distinct routing names.');
          slotHosts.flatMap(hostnameFamily).forEach(host => hosts.add(host));
        }
      }
    } catch (error) { throw new HttpError(400, (error as Error).message); }
    for (const host of hosts) {
      if (owners.has(host)) throw new HttpError(409, `Hostname ${host} is already used by ${owners.get(host)}.`);
      owners.set(host, service.name);
    }
  }
}

export function assertHostnameAvailable(candidate: RoutingService) {
  assertRoutingHostnames([...listServicesWithEnvironments().filter(service => service.id !== candidate.id), candidate]);
}

type RouteOverride = { serviceId: string; environmentId?: string; hostname?: string; environments?: ServiceWithEnvironments['environments'] };
export const buildCaddyfileContents = async (override?: RouteOverride) => {
  const services = listServicesWithEnvironments().map(service =>
    override?.hostname && override.serviceId === service.id ? { ...service, hostname: override.hostname, environments: override.environments ?? service.environments } : service);
  assertRoutingHostnames(services);
  const consoleTarget = env.consoleTargetOrigin;
  const blocks = services.filter((service) => override?.hostname || override?.serviceId !== service.id || override.environmentId).flatMap((service) => applicationRoutes(
    service, override?.serviceId === service.id && !override.hostname ? override.environmentId : service.activeTrafficId,
  ).map(({ route, target, slot }) => buildHostBlock(route.host, slot, target)));

  if (consoleTarget) {
    const consoleHost = env.consoleHost;
    const consoleApiTarget = env.dockerNetwork ? env.consoleApiTargetOrigin : `${env.routerTargetHost}:4201`;
    const consoleHttpBlock = `{
  encode gzip
  @api path /api/* /ws
  handle @api {
    reverse_proxy ${consoleApiTarget}${env.routerBehindProxy ? ` {\n${forwardedHeaders}    }` : ''}
  }
  handle {
    reverse_proxy ${consoleTarget}${env.routerBehindProxy ? ` {\n${forwardedHeaders}    }` : ''}
  }
}
`;
    if (useHttp) blocks.push(`http://${consoleHost} ${consoleHttpBlock}`);
    if (useHttps) {
      const consoleHttpsBlock = `{
  encode gzip
${tlsDirective}  @api path /api/* /ws
  handle @api {
    reverse_proxy ${consoleApiTarget}${env.routerBehindProxy ? ` {\n${forwardedHeaders}    }` : ''}
  }
  handle {
    reverse_proxy ${consoleTarget}${env.routerBehindProxy ? ` {\n${forwardedHeaders}    }` : ''}
  }
}
`;
      blocks.push(`https://${consoleHost} ${consoleHttpsBlock}`);
    }
  }

  const globalBlock = buildGlobalBlock();

  const revision = createHash('sha256').update(globalBlock + blocks.join('')).digest('hex');
  return `# Switchyard routes
# Revision: ${revision}
${globalBlock}
${useHttp ? `:80 {
  respond "Switchyard Caddy router is running (${revision})" 200
}
` : ''}
${blocks.join('\n')}
`;
};

let queued: Promise<unknown> = Promise.resolve();
let state: 'checking' | 'ready' | 'unavailable' | 'uncertain' = 'checking';
export const routingStatus = () => state;

function enqueue<T>(action: () => Promise<T> | T) {
  const result = queued.then(action);
  queued = result.catch(() => undefined);
  return result;
}

async function pushConfig(override?: RouteOverride) {
  if (!env.caddyAdminUrl) throw new Error('Caddy is not configured.');
  const adminBase = env.caddyAdminUrl.replace(/\/$/, '');
  const adminEndpoint = `${adminBase}/load`;
  const contents = await buildCaddyfileContents(override);
  // Caddy discards Caddyfile comments. Confirm the actual adapted JSON rather
  // than depending on a revision marker in an optional HTTP response route.
  const adapted = await fetch(`${adminBase}/adapt`, {
    method: 'POST',
    signal: AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'text/caddyfile' },
    body: contents,
  });
  if (!adapted.ok) throw new Error(`Caddy rejected configuration adaptation (HTTP ${adapted.status}).`);
  const { result: requested } = await adapted.json() as { result?: unknown };
  if (!requested || typeof requested !== 'object' || Array.isArray(requested)) {
    throw new Error('Caddy returned an invalid adapted configuration.');
  }
  const response = await fetch(adminEndpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requested),
  });
  if (!response.ok) throw new Error(`Caddy rejected the configuration (HTTP ${response.status}).`);
  const current = await fetch(`${adminBase}/config/`, { signal: AbortSignal.timeout(4000) });
  if (!current.ok || !isDeepStrictEqual(await current.json(), requested)) {
    throw new Error('Caddy could not confirm the requested configuration.');
  }
  state = 'ready';
  return adminEndpoint;
}

export const regenerateCaddyfile = () => enqueue(async () => {
  try {
    return await pushConfig();
  } catch (error) {
    if (state !== 'uncertain') state = 'unavailable';
    throw error;
  }
});

const applyRouteChange = (override: RouteOverride, commit: () => void, validate?: () => void) => enqueue(async () => {
  validate?.();
  try {
    if (state === 'uncertain') await pushConfig();
    await pushConfig(override);
    commit();
  } catch (error) {
    state = 'uncertain';
    try {
      await pushConfig();
    } catch {
      // The confirmed database route will be reapplied before the next change.
    }
    throw error;
  }
});

export const serializeRouteMutation = enqueue;
export const applyTrafficChange = (override: RouteOverride, commit: () => void) => applyRouteChange(override, commit);
export const applyHostnameChange = (serviceId: string, hostname: string, commit: () => void, environments?: ServiceWithEnvironments['environments']) =>
  applyRouteChange({ serviceId, hostname, environments }, commit, () => {
    assertRoutingHostnames(listServicesWithEnvironments().map(service => service.id === serviceId ? { ...service, hostname, environments: environments ?? service.environments } : service));
  });

export async function synchronizeCaddyOnStartup() {
  if (!env.caddyAdminUrl) return;
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    try {
      await regenerateCaddyfile();
      return;
    } catch (error) {
      if (attempt === 10) throw error;
      await delay(1000);
    }
  }
}
