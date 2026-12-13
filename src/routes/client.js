import { Router } from 'express';
import {
  clientRequestDetail,
  clientRequests,
} from '../controllers/requestController.js';
import {
  clientConsultationDetail,
  clientConsultations,
} from '../controllers/consultationController.js';
import { clientDashboard } from '../controllers/dashboardController.js';
import { requireRole } from '../middleware/auth.js';

const router = Router();

router.use(requireRole('CLIENT'));
router.get('/', clientDashboard);
router.get('/requests', clientRequests);
router.get('/requests/:id', clientRequestDetail);
router.get('/consultations', clientConsultations);
router.get('/consultations/:id', clientConsultationDetail);

export default router;
