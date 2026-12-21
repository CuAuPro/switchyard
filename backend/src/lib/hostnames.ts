import { isIP } from 'node:net';

export function normalizeHostname(value: string): string {
  const host = value.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253 || isIP(host) || !host.split('.').every(label =>
    label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
    throw new Error('Enter a valid hostname without a scheme, port, path, wildcard, or IP address.');
  }
  return host;
}

export function endpointHostname(hostname: string, endpoint?: string): string {
  const [first, ...rest] = normalizeHostname(hostname).split('.');
  const service = endpoint?.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  return normalizeHostname([service ? `${first}--${service}` : first, ...rest].join('.'));
}

export function prefixedHostname(hostname: string, prefix: string): string {
  return normalizeHostname(`${prefix}${hostname}`);
}

export function hostnameFamily(hostname: string): string[] {
  const host = normalizeHostname(hostname);
  return [host, ...['staging-', 'slot-a-', 'slot-b-'].map(prefix => prefixedHostname(host, prefix))];
}
