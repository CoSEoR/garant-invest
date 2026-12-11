import { Router } from 'express';
import { consultantDashboard } from '../controllers/dashboardController.js';
import { requireRole } from '../middleware/auth.js';

const router = Router();

router.use(requireRole('CONSULTANT'));
router.get('/', consultantDashboard);

export default router;
