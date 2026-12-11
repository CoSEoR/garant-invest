import { Router } from 'express';
import {
  blockUser,
  listUsers,
  reissueActivation,
  unblockUser,
} from '../controllers/adminController.js';
import { adminDashboard } from '../controllers/dashboardController.js';
import { requireRole } from '../middleware/auth.js';

const router = Router();

router.use(requireRole('ADMIN'));

router.get('/', adminDashboard);
router.get('/users', listUsers);
router.post('/users/:id/block', blockUser);
router.post('/users/:id/unblock', unblockUser);
router.post('/users/:id/reissue-activation', reissueActivation);

export default router;
