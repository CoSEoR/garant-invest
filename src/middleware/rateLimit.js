import { rateLimit } from 'express-rate-limit';
import config from '../config/env.js';

function buildLimiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => config.isTest,
    handler: (req, res, next) => {
      const error = new Error(message);
      error.status = 429;
      next(error);
    },
  });
}

/** Общий лимит для публичных страниц. */
export const globalRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  message: 'Слишком много запросов. Попробуйте позже.',
});

/** Ужесточённый лимит для чувствительных действий (будет применяться к формам). */
export const strictRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  message: 'Слишком много попыток. Попробуйте позже.',
});

/** Логин, активация, сброс пароля. */
export const authRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Слишком много попыток. Попробуйте позже.',
});

/** Публичная форма заявки. */
export const requestRateLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: 'Слишком много заявок с этого адреса. Попробуйте позже.',
});

export default globalRateLimiter;
