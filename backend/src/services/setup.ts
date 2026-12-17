import { signToken } from '../auth/jwt.js';
import { hashPassword } from '../auth/password.js';
import { createFirstAdmin, hasUsers } from '../db/users.js';
import { HttpError } from '../middleware/errorHandler.js';

type SetupPayload = {
  name: string;
  email: string;
  password: string;
};

export const getSetupStatus = async () => ({ initialized: hasUsers() });

export const initializeSetup = async ({ name, email, password }: SetupPayload) => {
  if (hasUsers()) throw new HttpError(409, 'Setup has already been completed');
  const passwordHash = await hashPassword(password);
  const user = createFirstAdmin({ email, name, passwordHash });
  if (!user) throw new HttpError(409, 'Setup has already been completed');

  return {
    token: signToken({ sub: user.id, email: user.email, role: user.role }),
    role: user.role,
    name: user.name,
  };
};
