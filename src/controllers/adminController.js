import config from '../config/env.js';
import prisma from '../config/database.js';
import { isUuid } from '../utils/normalize.js';
import { clientIp } from '../utils/http.js';
import { setFlash } from '../middleware/flash.js';
import { issueActivationForUser, setUserBlocked } from '../services/userService.js';
import { setConsultantAvailability } from '../services/consultationService.js';

const PAGE_SIZE = 50;

export async function listUsers(req, res) {
  const requestedPage = Number.parseInt(req.query.page ?? '1', 10);
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  const [total, users] = await Promise.all([
    prisma.user.count(),
    prisma.user.findMany({
      select: {
        id: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        firstName: true,
        lastName: true,
        middleName: true,
        timezone: true,
        isAvailable: true,
        activatedAt: true,
        blockedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
  ]);

  res.render('admin/users', {
    title: 'Пользователи',
    users,
    page,
    totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    total,
  });
}

export async function blockUser(req, res) {
  return changeBlockedState(req, res, true);
}

export async function unblockUser(req, res) {
  return changeBlockedState(req, res, false);
}

async function changeBlockedState(req, res, blocked) {
  const { id } = req.params;
  if (!isUuid(id)) {
    setFlash(req, 'error', 'Пользователь не найден.');
    return res.redirect('/admin/users');
  }

  const result = await setUserBlocked({
    actorId: req.user.id,
    targetUserId: id,
    blocked,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    const messages = {
      cannot_block_self: 'Нельзя заблокировать собственный аккаунт.',
      not_found: 'Пользователь не найден.',
      invalid_status: 'Действие недоступно для текущего статуса пользователя.',
    };
    setFlash(req, 'error', messages[result.code] ?? 'Не удалось изменить статус пользователя.');
    return res.redirect('/admin/users');
  }

  setFlash(
    req,
    'success',
    blocked ? 'Пользователь заблокирован, его сессии завершены.' : 'Пользователь разблокирован.',
  );
  return res.redirect('/admin/users');
}

export async function changeConsultantAvailability(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    setFlash(req, 'error', 'Пользователь не найден.');
    return res.redirect('/admin/users');
  }

  const isAvailable = ['1', 'on', 'true'].includes(String(req.body?.isAvailable ?? ''));
  const result = await setConsultantAvailability({
    consultantId: id,
    isAvailable,
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    setFlash(
      req,
      'error',
      result.code === 'not_found'
        ? 'Консультант не найден.'
        : 'Не удалось изменить доступность консультанта.',
    );
    return res.redirect('/admin/users');
  }

  setFlash(
    req,
    'success',
    isAvailable
      ? 'Доступность консультанта включена.'
      : 'Доступность консультанта выключена.',
  );
  return res.redirect('/admin/users');
}

export async function reissueActivation(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    setFlash(req, 'error', 'Пользователь не найден.');
    return res.redirect('/admin/users');
  }

  const result = await issueActivationForUser(id, req.user.id);
  if (!result.ok) {
    const messages = {
      not_found: 'Пользователь не найден.',
      invalid_status: 'Ссылка доступна только для неактивированного клиента или приглашённого консультанта.',
    };
    setFlash(req, 'error', messages[result.code] ?? 'Не удалось выпустить ссылку.');
    return res.redirect('/admin/users');
  }

  if (config.isProduction) {
    setFlash(req, 'success', 'Ссылка активации сформирована и будет отправлена письмом.');
  } else {
    setFlash(req, 'success', `Ссылка активации (dev): ${result.link}`);
  }
  return res.redirect('/admin/users');
}
