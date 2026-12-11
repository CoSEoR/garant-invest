import { Router } from 'express';
import {
  activate,
  forgotPassword,
  login,
  logout,
  resetPassword,
  showActivation,
  showForgotPassword,
  showLogin,
  showResetPassword,
} from '../controllers/authController.js';
import { requireAuth, requireGuest } from '../middleware/auth.js';
import { authRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.get('/login', requireGuest, showLogin);
router.post('/login', requireGuest, authRateLimiter, login);
router.post('/logout', requireAuth, logout);

router.get('/forgot-password', requireGuest, showForgotPassword);
router.post('/forgot-password', requireGuest, authRateLimiter, forgotPassword);

router.get('/activate/:token', requireGuest, showActivation);
router.post('/activate/:token', requireGuest, authRateLimiter, activate);

router.get('/reset-password/:token', requireGuest, showResetPassword);
router.post('/reset-password/:token', requireGuest, authRateLimiter, resetPassword);

export default router;
