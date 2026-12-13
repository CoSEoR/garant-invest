import { Router } from 'express';
import {
  consultantChangeStatus,
  consultantQueue,
  consultantRequestDetail,
  consultantRequests,
  consultantTakeRequest,
} from '../controllers/requestController.js';
import {
  addNote,
  cancelConsultationAction,
  completeConsultationAction,
  consultantConsultationDetail,
  consultantConsultations,
  createFollowUp,
  createIntroductory,
  deleteNote,
  noShowConsultationAction,
  setAvailability,
  showConsultationForm,
  updateNote,
} from '../controllers/consultationController.js';
import { consultantDashboard } from '../controllers/dashboardController.js';
import { requireRole } from '../middleware/auth.js';
import { strictRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.use(requireRole('CONSULTANT'));
router.get('/', consultantDashboard);
router.post('/availability', setAvailability);

router.get('/queue', consultantQueue);
router.post('/requests/:id/take', consultantTakeRequest);

router.get('/requests/:requestId/consultations/new', showConsultationForm);
router.post(
  '/requests/:requestId/consultations/introductory',
  strictRateLimiter,
  createIntroductory,
);
router.post('/requests/:requestId/consultations/follow-up', strictRateLimiter, createFollowUp);

router.get('/requests', consultantRequests);
router.get('/requests/:id', consultantRequestDetail);
router.post('/requests/:id/status', consultantChangeStatus);

router.get('/consultations', consultantConsultations);
router.get('/consultations/:id', consultantConsultationDetail);
router.post('/consultations/:id/complete', completeConsultationAction);
router.post('/consultations/:id/cancel', cancelConsultationAction);
router.post('/consultations/:id/no-show', noShowConsultationAction);
router.post('/consultations/:id/notes', addNote);
router.post('/consultations/:id/notes/:noteId', updateNote);
router.post('/consultations/:id/notes/:noteId/delete', deleteNote);

export default router;
