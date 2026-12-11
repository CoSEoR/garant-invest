import { Router } from 'express';
import { home, health } from '../controllers/publicController.js';
import authRoutes from './auth.js';
import accountRoutes from './account.js';
import clientRoutes from './client.js';
import consultantRoutes from './consultant.js';
import adminRoutes from './admin.js';

const router = Router();

router.get('/', home);
router.get('/health', health);

router.use('/auth', authRoutes);
router.use('/account', accountRoutes);
router.use('/client', clientRoutes);
router.use('/consultant', consultantRoutes);
router.use('/admin', adminRoutes);

export default router;
