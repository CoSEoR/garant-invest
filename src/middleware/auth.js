import prisma from '../config/database.js';
import { isUuid } from '../utils/normalize.js';
import { dashboardPath } from '../utils/user.js';
import { destroySession } from '../services/sessionService.js';
import { setFlash } from './flash.js';

export async function attachUser(req, res, next) {
  res.locals.currentUser = null;

  if (!req.session?.userId) {
    return next();
  }

  if (!isUuid(req.session.userId)) {
    await destroySession(req);
    res.clearCookie('garant.sid');
    return next();
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: req.session.userId } });

    if (
      !user ||
      user.status !== 'ACTIVE' ||
      user.sessionVersion !== req.session.sessionVersion
    ) {
      await destroySession(req);
      res.clearCookie('garant.sid');
      return next();
    }

    req.user = user;
    res.locals.currentUser = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireAuth(req, res, next) {
  if (req.user) {
    return next();
  }

  setFlash(req, 'error', 'Для доступа к этой странице необходимо войти в аккаунт.');
  const nextPath = req.method === 'GET' ? req.originalUrl : '';
  const query = nextPath ? `?next=${encodeURIComponent(nextPath)}` : '';
  return res.redirect(`/auth/login${query}`);
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      setFlash(req, 'error', 'Для доступа к этой странице необходимо войти в аккаунт.');
      const nextPath = req.method === 'GET' ? req.originalUrl : '';
      const query = nextPath ? `?next=${encodeURIComponent(nextPath)}` : '';
      return res.redirect(`/auth/login${query}`);
    }

    if (!roles.includes(req.user.role)) {
      const error = new Error('Недостаточно прав для выполнения действия.');
      error.status = 403;
      return next(error);
    }

    return next();
  };
}

export function requireGuest(req, res, next) {
  if (req.user) {
    return res.redirect(dashboardPath(req.user));
  }
  return next();
}
