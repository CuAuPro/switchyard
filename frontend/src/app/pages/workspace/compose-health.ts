import YAML from 'yaml';

/** Detect Compose-defined checks; disabled checks do not lock the UI control. */
export function hasComposeHealthcheck(source: string): boolean {
  try {
    const document = YAML.parse(source, { merge: true });
    const services = document?.services;
    if (!services || typeof services !== 'object' || Array.isArray(services))
      return false;
    return Object.values(services).some((service) => {
      if (!service || typeof service !== 'object') return false;
      const check = (service as Record<string, unknown>)['healthcheck'];
      if (!check || typeof check !== 'object' || Array.isArray(check))
        return false;
      const options = check as Record<string, unknown>;
      return (
        options['disable'] !== true &&
        !(Array.isArray(options['test']) && options['test'][0] === 'NONE')
      );
    });
  } catch {
    // Incomplete pasted YAML remains editable and is validated on submission.
    return false;
  }
}
