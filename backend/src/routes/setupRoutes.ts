import { Router } from 'express';

import { setupInitialize, setupStatus } from '../controllers/setupController.js';

const router = Router();

router.get('/status', setupStatus);
router.post('/initialize', setupInitialize);

export default router;
