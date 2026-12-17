import { Router } from 'express';

import { getStats } from '../controllers/systemController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { regenerateCaddyfile, routingStatus } from '../lib/caddyfile.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

router.get('/stats', authenticate, getStats);
router.get('/routing', authenticate, (_req, res) => res.json({ status: routingStatus() }));
router.post('/routing/reconcile', authenticate, authorize(['admin', 'operator']), async (_req, res) => {
  try {
    await regenerateCaddyfile();
    res.json({ status: routingStatus() });
  } catch {
    throw new HttpError(503, 'Caddy is unavailable. Check the router and retry.');
  }
});

export default router;

