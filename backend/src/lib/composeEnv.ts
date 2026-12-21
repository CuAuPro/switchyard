import YAML from 'yaml';

// Uploaded slot variables stand in for the repository's .env file. Never read
// env_file paths from the Switchyard host or use Switchyard's own root .env.
export function validateComposeEnvFile(service: Record<string, unknown>, name: string) {
  if (service.env_file === undefined) return;
  const files = Array.isArray(service.env_file) ? service.env_file : [service.env_file];
  for (const file of files) {
    const path = typeof file === 'string' ? file : (file && typeof file === 'object' ? file.path : undefined);
    if (path !== '.env' && path !== './.env') {
      throw new Error(`${name}: only env_file: .env is supported. Paste or upload its contents in the slot environment variables.`);
    }
    if (typeof file === 'object' && file?.format && file.format !== 'raw') {
      throw new Error(`${name}: unsupported env_file format.`);
    }
  }
}

export const literalComposeVariables = (variables: Record<string, string>) =>
  Object.fromEntries(Object.entries(variables).map(([key, value]) => [key, value.replace(/\$/g, '$$$$')]));

export function materializeComposeEnvironment(source: string, variables: Record<string, string> = {}) {
  const doc = YAML.parse(source, { merge: true });
  for (const [name, service] of Object.entries(doc.services ?? {}) as Array<[string, Record<string, unknown>]>) {
    validateComposeEnvFile(service, name);
    if (service.env_file === undefined) continue;
    delete service.env_file;
    const existing = Array.isArray(service.environment)
      ? Object.fromEntries(service.environment.map((entry: string) => {
          const separator = entry.indexOf('=');
          return separator < 0 ? [entry, null] : [entry.slice(0, separator), entry.slice(separator + 1)];
        }))
      : service.environment ?? {};
    service.environment = { ...literalComposeVariables(variables), ...existing };
  }
  return YAML.stringify(doc);
}
