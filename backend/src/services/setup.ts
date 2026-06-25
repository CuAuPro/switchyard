import { signToken } from '../auth/jwt.js';
import { hashPassword } from '../auth/password.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../middleware/errorHandler.js';

type SetupPayload = {
  name: string;
  email: string;
  password: string;
};

export const getSetupStatus = async () => {
  const userCount = await prisma.user.count();
  return { initialized: userCount > 0 };
};

export const initializeSetup = async ({ name, email, password }: SetupPayload) => {
  const user = await prisma.$transaction(async (tx) => {
    const userCount = await tx.user.count();
    if (userCount > 0) {
      throw new HttpError(409, 'Setup has already been completed');
    }

    const passwordHash = await hashPassword(password);

    return tx.user.create({
      data: {
        email,
        name,
        passwordHash,
        role: 'admin',
      },
    });
  });

  return {
    token: signToken({ sub: user.id, email: user.email, role: user.role }),
    role: user.role,
    name: user.name,
  };
};
