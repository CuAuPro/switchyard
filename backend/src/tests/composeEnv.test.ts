import YAML from 'yaml';
import { materializeComposeEnvironment, validateComposeEnvFile } from '../lib/composeEnv.js';

describe('slot .env references in Compose', () => {
  it.each(['.env', './.env', ['.env'], [{ path: '.env', required: true }]])('accepts supported references: %j', (file) => {
    expect(() => validateComposeEnvFile({ env_file: file }, 'app')).not.toThrow();
  });
  it.each(['/etc/secrets', '../.env', '.env.production', ['.env', 'other.env']])('rejects external references: %j', (file) => {
    expect(() => validateComposeEnvFile({ env_file: file }, 'app')).toThrow('only env_file: .env');
  });
  it('replaces references for routed and background services, preserving explicit Compose settings', () => {
    const source = `x-logging: &logs
  driver: json-file
services:
  app:
    image: example/app:1
    expose: [8080]
    env_file: .env
    logging: *logs
  worker:
    image: example/worker:1
    env_file: [./.env]
    environment: [NODE_ENV=production]
  unrelated:
    image: example/other:1
`;
    const output = materializeComposeEnvironment(source, { TOKEN: 'synthetic-$TOKEN', NODE_ENV: 'development' });
    const doc = YAML.parse(output);
    expect(doc.services.app.env_file).toBeUndefined();
    expect(doc.services.worker.env_file).toBeUndefined();
    expect(doc.services.app.environment).toEqual({ TOKEN: 'synthetic-$$TOKEN', NODE_ENV: 'development' });
    expect(doc.services.worker.environment.NODE_ENV).toBe('production');
    expect(doc.services.worker.environment.TOKEN).toBe('synthetic-$$TOKEN');
    expect(doc.services.unrelated.environment).toBeUndefined();
    expect(doc.services.app.logging.driver).toBe('json-file');
    expect(source).toContain('env_file: .env');
  });
  it('uses an empty variable set when none is provided, without reading a host .env', () => {
    const doc = YAML.parse(materializeComposeEnvironment('services: { app: { image: "example/app:1", env_file: .env } }'));
    expect(doc.services.app.environment).toEqual({});
  });
});
