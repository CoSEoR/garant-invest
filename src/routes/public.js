import { Router } from 'express';
import {
  aboutPage,
  articlePage,
  articlesPage,
  home,
  health,
  privacyPage,
  requestSuccess,
  reviewsPage,
  servicePage,
  showRequestForm,
  submitRequest,
  userAgreementPage,
} from '../controllers/publicController.js';
import { requestRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.get('/', home);
router.get('/health', health);

router.get('/services/:slug', servicePage);
router.get('/articles', articlesPage);
router.get('/articles/:slug', articlePage);
router.get('/reviews', reviewsPage);
router.get('/about', aboutPage);
router.get('/privacy', privacyPage);
router.get('/user-agreement', userAgreementPage);

router.get('/request', showRequestForm);
router.post('/request', requestRateLimiter, submitRequest);
router.get('/request/success', requestSuccess);

export default router;
