import { prisma } from '../lib/prisma.js';
import { HttpError } from '../middleware/errorHandler.js';
import { getSetupStatus, initializeSetup } from '../services/setup.js';

describe('setup flow', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('reports not initialized when no users exist', async () => {
    (prisma.user.count as jest.Mock).mockResolvedValue(0);

    await expect(getSetupStatus()).resolves.toEqual({ initialized: false });
  });

  it('creates the first admin user once', async () => {
    (prisma.$transaction as jest.Mock).mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) =>
      callback(prisma as typeof prisma),
    );
    (prisma.user.count as jest.Mock).mockResolvedValue(0);
    (prisma.user.create as jest.Mock).mockResolvedValue({
      id: 'user-1',
      email: 'admin@switchyard.dev',
      name: 'Switchyard Admin',
      role: 'admin',
    });

    const result = await initializeSetup({
      name: 'Switchyard Admin',
      email: 'admin@switchyard.dev',
      password: 'Switchyard!123',
    });

    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'admin@switchyard.dev',
          name: 'Switchyard Admin',
          role: 'admin',
        }),
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        name: 'Switchyard Admin',
        role: 'admin',
        token: expect.any(String),
      }),
    );
  });

  it('rejects repeated initialization', async () => {
    (prisma.$transaction as jest.Mock).mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) =>
      callback(prisma as typeof prisma),
    );
    (prisma.user.count as jest.Mock).mockResolvedValue(1);

    await expect(
      initializeSetup({
        name: 'Switchyard Admin',
        email: 'admin@switchyard.dev',
        password: 'Switchyard!123',
      }),
    ).rejects.toBeInstanceOf(HttpError);
  });
});
