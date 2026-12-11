import { Router } from 'express';
import {
  changeOwnPassword,
  showChangePassword,
  showProfile,
  updateOwnProfile,
} from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { strictRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.use(requireAuth);

router.get('/password', showChangePassword);
router.post('/password', strictRateLimiter, changeOwnPassword);

router.get('/profile', showProfile);
router.post('/profile', strictRateLimiter, updateOwnProfile);

export default router;
