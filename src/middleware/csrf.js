import { doubleCsrf } from 'csrf-csrf';
import config from '../config/env.js';

const {
  generateCsrfToken,
  validateRequest,
  doubleCsrfProtection,
  invalidCsrfTokenError,
} = doubleCsrf({
  getSecret: () => config.sessionSecret,
  getSessionIdentifier: (req) => req.sessionID || 'anonymous',
  cookieName: config.sessionCookieSecure ? '__Host-garant.csrf' : 'garant.csrf',
  cookieOptions: {
    sameSite: 'lax',
    path: '/',
    secure: config.sessionCookieSecure,
    httpOnly: true,
  },
  size: 32,
  ignoredMethods: ['GET', 'HEAD', 'OPTIONS'],
  getCsrfTokenFromRequest: (req) => {
    const bodyToken = req.body?._csrf;
    if (typeof bodyToken === 'string' && bodyToken.length > 0) {
      return bodyToken;
    }
    return req.headers['x-csrf-token'];
  },
  // Webhook платёжного шлюза исключается из CSRF-защиты (проверяется по подписи).
  skipCsrfProtection: (req) => req.path.startsWith('/payments/robokassa/'),
});

/**
 * Сессия должна сохраняться до выдачи CSRF-токена, иначе при следующем
 * запросе идентификатор сессии изменится и токен станет недействительным.
 */
export function ensureCsrfSession(req, _res, next) {
  if (req.session && !req.session.csrfInitialized) {
    req.session.csrfInitialized = true;
  }
  next();
}

export function csrfTokenLocals(req, res, next) {
  if (typeof req.csrfToken === 'function') {
    res.locals.csrfToken = req.csrfToken();
  } else {
    res.locals.csrfToken = '';
  }
  next();
}

export {
  doubleCsrfProtection,
  generateCsrfToken,
  invalidCsrfTokenError,
  validateRequest,
};
