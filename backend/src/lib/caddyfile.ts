import type { Prisma } from '@prisma/client';
import fetch from 'node-fetch';

import { env } from '../config/env.js';
import { parseEnvironmentMetadata } from './environmentMetadata.js';
import { prisma } from './prisma.js';

const sanitizeHost = (name: string) => name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
const ensureDomain = (value: string) => value.replace(/^\./, '') || 'switchyard.localhost';
const SLOT_A_LABEL = 'slot-a';
const SLOT_B_LABEL = 'slot-b';
const hasCustomTls = Boolean(env.caddyTlsCertFile && env.caddyTlsKeyFile);
const tlsDirective = hasCustomTls ? `  tls ${env.caddyTlsCertFile} ${env.caddyTlsKeyFile}\n` : '';

const resolveProxyTarget = (environment: {
  targetUrl: string;
  metadata: Prisma.JsonValue | null;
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
  environment: { label: string; targetUrl: string; metadata: Prisma.JsonValue | null },
) => {
  const siteLabel = host.startsWith('http://') || host.startsWith('https://') ? host : hasCustomTls ? `https://${host}` : `http://${host}`;
  const proxyTarget = resolveProxyTarget(environment);
  return `${siteLabel} {
  encode gzip
${tlsDirective}  reverse_proxy ${proxyTarget} {
    header_up X-Switchyard-Env ${environment.label}
  }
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
${hasCustomTls ? '' : '  auto_https off\n'}
}
`;
};

const resolvePublicServiceSlug = (
  serviceName: string,
  environments: Array<{ metadata: Prisma.JsonValue | null }>,
) => {
  for (const environment of environments) {
    const meta = parseEnvironmentMetadata(environment.metadata);
    if (meta.runtimeKind === 'docker-compose' && meta.composeService) {
      return sanitizeHost(meta.composeService);
    }
  }
  return sanitizeHost(serviceName);
};

export const buildCaddyfileContents = async () => {
  const services = await prisma.service.findMany({ include: { environments: true } });
  const blocks: string[] = [];
  const routerDomain = ensureDomain(env.routerDomain);
  const consoleSubdomain = env.consoleSubdomain ? sanitizeHost(env.consoleSubdomain.replace(/^https?:\/\//i, '')) : '';
  const consoleTarget = env.consoleTargetOrigin;

  const buildHostname = (serviceSlug: string, prefix?: string) => {
    if (prefix) {
      return `${prefix}-${serviceSlug}.${routerDomain}`;
    }
    return `${serviceSlug}.${routerDomain}`;
  };

  for (const service of services) {
    const slotA = service.environments.find((env) => env.label === SLOT_A_LABEL);
    const slotB = service.environments.find((env) => env.label === SLOT_B_LABEL);
    const activeTargets = service.environments.filter((env) => env.isActive);
    const liveTarget = activeTargets[0] ?? slotB ?? slotA;
    const standbyTarget = service.environments.find((env) => !env.isActive) ?? (liveTarget?.id === slotA?.id ? slotB : slotA);
    const publicServiceSlug = resolvePublicServiceSlug(service.name, [
      ...(liveTarget ? [liveTarget] : []),
      ...(slotA ? [slotA] : []),
      ...(slotB ? [slotB] : []),
      ...(standbyTarget ? [standbyTarget] : []),
    ]);

    if (slotA) {
      const slotAHost = buildHostname(publicServiceSlug, SLOT_A_LABEL);
      blocks.push(buildHostBlock(slotAHost, slotA));
    }

    if (slotB) {
      const slotBHost = buildHostname(publicServiceSlug, SLOT_B_LABEL);
      blocks.push(buildHostBlock(slotBHost, slotB));
    }

    if (liveTarget) {
      const liveHost = buildHostname(publicServiceSlug);
      blocks.push(buildHostBlock(liveHost, liveTarget));
    }

    if (standbyTarget) {
      const stagingHost = buildHostname(publicServiceSlug, 'staging');
      blocks.push(buildHostBlock(stagingHost, standbyTarget));
    }
  }

  if (consoleSubdomain && consoleTarget) {
    const consoleHost = `${consoleSubdomain}.${routerDomain}`;
    const consoleApiTarget = env.dockerNetwork ? 'http://backend:4201' : `${env.routerTargetHost}:4201`;
    const consoleHttpBlock = `{
  encode gzip
  @api path /api/* /ws
  handle @api {
    reverse_proxy ${consoleApiTarget}
  }
  handle {
    reverse_proxy ${consoleTarget}
  }
}
`;
    blocks.push(`http://${consoleHost} ${consoleHttpBlock}`);
    if (hasCustomTls) {
      const consoleHttpsBlock = `{
  encode gzip
${tlsDirective}  @api path /api/* /ws
  handle @api {
    reverse_proxy ${consoleApiTarget}
  }
  handle {
    reverse_proxy ${consoleTarget}
  }
}
`;
      blocks.push(`https://${consoleHost} ${consoleHttpsBlock}`);
    }
  }

  const globalBlock = buildGlobalBlock();

  return `# Auto generated by Switchyard on ${new Date().toISOString()}
${globalBlock}
:80 {
  respond "Switchyard Caddy router is running" 200
}

${blocks.join('\n')}
`;
};

export const regenerateCaddyfile = async () => {
  const contents = await buildCaddyfileContents();

  if (!env.caddyAdminUrl) {
    throw new Error('CADDY_ADMIN_URL must be set to load the router via API.');
  }

  const adminEndpoint = `${env.caddyAdminUrl.replace(/\/$/, '')}/load?adapter=caddyfile`;
  const response = await fetch(adminEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/caddyfile' },
    body: contents,
  });
  if (!response.ok) {
    throw new Error(`Caddy admin responded with ${response.status}`);
  }
  console.log(`[CADDY] Loaded router config via admin API (${adminEndpoint})`);
  return adminEndpoint;
};
