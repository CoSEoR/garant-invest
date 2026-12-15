import { Router } from 'express';
import {
  clientRequestDetail,
  clientRequests,
} from '../controllers/requestController.js';
import {
  clientCancelConsultationAction,
  clientConsultationDetail,
  clientConsultations,
} from '../controllers/consultationController.js';
import { clientDashboard } from '../controllers/dashboardController.js';
import { requireRole } from '../middleware/auth.js';
import { strictRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.use(requireRole('CLIENT'));
router.get('/', clientDashboard);
router.get('/requests', clientRequests);
router.get('/requests/:id', clientRequestDetail);
router.get('/consultations', clientConsultations);
router.get('/consultations/:id', clientConsultationDetail);
router.post('/consultations/:id/cancel', strictRateLimiter, clientCancelConsultationAction);

export default router;
