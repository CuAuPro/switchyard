import { Router } from 'express';

import {
  deploy,
  getServices,
  getService,
  getReleaseSource,
  preflightService,
  retryRelease,
  patchService,
  postService,
  removeEnv,
  removeService,
  startEnv,
  stopEnv,
  streamEnvLogs,
  switchEnv,
} from '../controllers/serviceController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { getResourceMetrics } from '../services/resourceMetrics.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

router.get('/', authenticate, getServices);
router.post('/preflight', authenticate, authorize(['admin', 'operator']), preflightService);
router.post('/', authenticate, authorize(['admin', 'operator']), postService);
router.get('/:serviceId', authenticate, getService);
router.get('/:serviceId/resources', authenticate, async (req, res) => {
  if (typeof req.params.serviceId !== 'string') throw new HttpError(400, 'Invalid app id.');
  res.json(await getResourceMetrics(req.params.serviceId));
});
router.patch('/:serviceId', authenticate, authorize(['admin', 'operator']), patchService);
router.post('/:serviceId/deployments', authenticate, authorize(['admin', 'operator']), deploy);
router.post('/:serviceId/deployments/retry', authenticate, authorize(['admin', 'operator']), retryRelease);
router.post('/:serviceId/switch', authenticate, authorize(['admin', 'operator']), switchEnv);
router.post('/:serviceId/environments/:label/start', authenticate, authorize(['admin', 'operator']), startEnv);
router.post('/:serviceId/environments/:label/stop', authenticate, authorize(['admin', 'operator']), stopEnv);
router.get('/:serviceId/environments/:label/release-source', authenticate, authorize(['admin', 'operator']), getReleaseSource);
router.get('/:serviceId/environments/:label/logs', authenticate, streamEnvLogs);
router.delete('/:serviceId/environments/:label', authenticate, authorize(['admin', 'operator']), removeEnv);
router.delete('/:serviceId', authenticate, authorize(['admin', 'operator']), removeService);

export default router;
