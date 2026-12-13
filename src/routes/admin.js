import { Router } from 'express';
import {
  archiveServiceAction,
  articleEditForm,
  articleNewForm,
  articlesList,
  createArticleAction,
  createServiceAction,
  deleteArticleAction,
  moderateReviewAction,
  reviewsList,
  serviceEditForm,
  serviceNewForm,
  servicesList,
  settingsPage,
  updateArticleAction,
  updateServiceAction,
  updateSettingsAction,
  uploadArticleImage,
} from '../controllers/adminContentController.js';
import {
  blockUser,
  changeConsultantAvailability,
  listUsers,
  reissueActivation,
  unblockUser,
} from '../controllers/adminController.js';
import { adminDashboard } from '../controllers/dashboardController.js';
import {
  adminConsultationDetail,
  adminConsultations,
} from '../controllers/consultationController.js';
import {
  adminCancelRequest,
  adminReassignRequest,
  adminRequestDetail,
  adminRequests,
} from '../controllers/requestController.js';
import { requireRole } from '../middleware/auth.js';

const router = Router();

router.use(requireRole('ADMIN'));

router.get('/', adminDashboard);
router.get('/users', listUsers);
router.post('/users/:id/block', blockUser);
router.post('/users/:id/unblock', unblockUser);
router.post('/users/:id/availability', changeConsultantAvailability);
router.post('/users/:id/reissue-activation', reissueActivation);

router.get('/requests', adminRequests);
router.get('/requests/:id', adminRequestDetail);
router.post('/requests/:id/reassign', adminReassignRequest);
router.post('/requests/:id/cancel', adminCancelRequest);

router.get('/consultations', adminConsultations);
router.get('/consultations/:id', adminConsultationDetail);

router.get('/services', servicesList);
router.get('/services/new', serviceNewForm);
router.post('/services', createServiceAction);
router.get('/services/:id/edit', serviceEditForm);
router.post('/services/:id', updateServiceAction);
router.post('/services/:id/archive', archiveServiceAction);
router.post('/services/:id/unarchive', archiveServiceAction);

router.get('/articles', articlesList);
router.get('/articles/new', articleNewForm);
router.post('/articles', createArticleAction);
router.get('/articles/:id/edit', articleEditForm);
router.post('/articles/:id', updateArticleAction);
router.post('/articles/:id/delete', deleteArticleAction);
router.post('/uploads/image', uploadArticleImage);

router.get('/reviews', reviewsList);
router.post('/reviews/:id/moderate', moderateReviewAction);

router.get('/settings', settingsPage);
router.post('/settings', updateSettingsAction);

export default router;
