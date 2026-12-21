import { buildDockerRunArgs } from '../lib/docker.js';

describe('image container port publishing', () => {
  const options = {
    name: 'slot',
    image: 'example/app:1',
    containerPort: 8080,
    network: 'test-network',
  };
  it('creates a private network container without publishing a host port by default', () => {
    const args = buildDockerRunArgs(options);
    expect(args).not.toContain('-p');
    expect(args).not.toContain('-P');
    expect(args).toEqual(expect.arrayContaining(['--network', 'test-network']));
  });
  it('adds a host mapping only when a host port is explicitly supplied', () => {
    expect(buildDockerRunArgs({ ...options, hostPort: 4100 })).toEqual(
      expect.arrayContaining(['-p', '4100:8080']),
    );
  });
  it('rejects private containers that cannot join a shared network', () => {
    expect(() => buildDockerRunArgs({ ...options, network: undefined })).toThrow(
      'shared Docker network',
    );
  });
});
