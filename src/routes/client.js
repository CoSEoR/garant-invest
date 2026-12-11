import { Router } from 'express';
import { clientDashboard } from '../controllers/dashboardController.js';
import { requireRole } from '../middleware/auth.js';

const router = Router();

router.use(requireRole('CLIENT'));
router.get('/', clientDashboard);

export default router;
