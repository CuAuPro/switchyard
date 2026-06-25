import { Request, Response } from 'express';

import { initializeSetup, getSetupStatus } from '../services/setup.js';
import { HttpError } from '../middleware/errorHandler.js';
import { setupInitializationSchema } from '../utils/validators.js';

export const setupStatus = async (_req: Request, res: Response) => {
  res.json(await getSetupStatus());
};

export const setupInitialize = async (req: Request, res: Response) => {
  const parsed = setupInitializationSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.message);
  }

  const session = await initializeSetup(parsed.data);
  res.status(201).json(session);
};
