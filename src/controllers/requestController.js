import { clientIp } from '../utils/http.js';
import { isUuid } from '../utils/normalize.js';
import { parsePage } from '../utils/pagination.js';
import { requestStatusLabel } from '../utils/requestStatus.js';
import { setFlash } from '../middleware/flash.js';
import {
  getAdminRequest,
  getClientRequest,
  getConsultantRequest,
  listAdminRequests,
  listAssignableConsultants,
  listClientRequests,
  listConsultantRequests,
  listUnassignedRequests,
} from '../services/requestQueryService.js';
import {
  changeRequestStatus,
  reassignRequest,
  takeRequestFromQueue,
} from '../services/requestWorkflowService.js';

const CLIENT_PAGE_SIZE = 10;
const CONSULTANT_PAGE_SIZE = 10;
const ADMIN_PAGE_SIZE = 20;

function renderNotFound(res) {
  return res.status(404).render('public/404', {
    title: 'Заявка не найдена',
  });
}

function invalidId(req, res, fallback) {
  setFlash(req, 'error', 'Заявка не найдена.');
  res.redirect(fallback);
}

export async function clientRequests(req, res) {
  const page = parsePage(req.query.page);
  const { items, pagination } = await listClientRequests({
    clientId: req.user.id,
    page,
    pageSize: CLIENT_PAGE_SIZE,
  });

  return res.render('client/requests', {
    title: 'Мои заявки',
    requests: items,
    pagination,
  });
}

export async function clientRequestDetail(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const request = await getClientRequest({
    requestId: req.params.id,
    clientId: req.user.id,
  });

  if (!request) {
    return renderNotFound(res);
  }

  return res.render('client/request-detail', {
    title: `Заявка №${request.number}`,
    request,
  });
}

export async function consultantQueue(req, res) {
  const page = parsePage(req.query.page);
  const { items, pagination } = await listUnassignedRequests({
    page,
    pageSize: CONSULTANT_PAGE_SIZE,
  });

  return res.render('consultant/queue', {
    title: 'Очередь «Неназначенные»',
    requests: items,
    pagination,
  });
}

export async function consultantTakeRequest(req, res) {
  if (!isUuid(req.params.id)) {
    return invalidId(req, res, '/consultant/queue');
  }

  const result = await takeRequestFromQueue({
    requestId: req.params.id,
    consultant: req.user,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    const messages = {
      not_found: 'Заявка не найдена.',
      already_taken: 'Заявку уже взял другой консультант. Список обновлён.',
    };
    setFlash(req, 'error', messages[result.code] ?? 'Не удалось взять заявку в работу.');
    return res.redirect('/consultant/queue');
  }

  setFlash(req, 'success', `Заявка №${result.request.number} назначена вам.`);
  return res.redirect(`/consultant/requests/${result.request.id}`);
}

export async function consultantRequests(req, res) {
  const page = parsePage(req.query.page);
  const { items, pagination } = await listConsultantRequests({
    consultantId: req.user.id,
    page,
    pageSize: CONSULTANT_PAGE_SIZE,
  });

  return res.render('consultant/requests', {
    title: 'Назначенные заявки',
    requests: items,
    pagination,
  });
}

export async function consultantRequestDetail(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const request = await getConsultantRequest({
    requestId: req.params.id,
    consultantId: req.user.id,
  });

  if (!request) {
    return renderNotFound(res);
  }

  return res.render('consultant/request-detail', {
    title: `Заявка №${request.number}`,
    request,
  });
}

export async function consultantChangeStatus(req, res) {
  if (!isUuid(req.params.id)) {
    return invalidId(req, res, '/consultant/requests');
  }

  const targetStatus = req.body?.status;
  const result = await changeRequestStatus({
    requestId: req.params.id,
    actor: req.user,
    targetStatus,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    const messages = {
      not_found: 'Заявка не найдена.',
      not_owner: 'Заявка назначена другому консультанту.',
      invalid_transition: 'Этот переход статуса недоступен.',
      forbidden_transition: 'Недостаточно прав для этого перехода статуса.',
      stale: 'Статус заявки уже изменился. Обновите страницу.',
    };
    setFlash(req, 'error', messages[result.code] ?? 'Не удалось изменить статус заявки.');
    return res.redirect(`/consultant/requests/${req.params.id}`);
  }

  setFlash(
    req,
    'success',
    `Статус заявки изменён на «${requestStatusLabel(result.request.status)}».`,
  );
  return res.redirect(`/consultant/requests/${result.request.id}`);
}

export async function adminRequests(req, res) {
  const page = parsePage(req.query.page);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
  const allowedStatuses = ['NEW', 'ASSIGNED', 'IN_PROGRESS', 'CLOSED', 'CANCELLED'];
  const filter = allowedStatuses.includes(status) ? status : null;

  const { items, pagination } = await listAdminRequests({
    page,
    pageSize: ADMIN_PAGE_SIZE,
    status: filter,
  });

  return res.render('admin/requests', {
    title: 'Заявки',
    requests: items,
    pagination,
    statusFilter: filter,
  });
}

export async function adminRequestDetail(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const { request, auditLogs } = await getAdminRequest(req.params.id);
  if (!request) {
    return renderNotFound(res);
  }

  const consultants = await listAssignableConsultants();

  return res.render('admin/request-detail', {
    title: `Заявка №${request.number}`,
    request,
    auditLogs,
    consultants,
  });
}

export async function adminReassignRequest(req, res) {
  if (!isUuid(req.params.id)) {
    return invalidId(req, res, '/admin/requests');
  }

  const consultantId = typeof req.body?.consultantId === 'string' ? req.body.consultantId : '';
  if (!isUuid(consultantId)) {
    setFlash(req, 'error', 'Выберите консультанта.');
    return res.redirect(`/admin/requests/${req.params.id}`);
  }

  const result = await reassignRequest({
    requestId: req.params.id,
    consultantId,
    actorId: req.user.id,
    comment: typeof req.body?.comment === 'string' ? req.body.comment.trim() : '',
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    const messages = {
      not_found: 'Заявка не найдена.',
      invalid_consultant: 'Выбранный пользователь не является консультантом.',
      consultant_inactive: 'Консультант заблокирован или ещё не активирован.',
      terminal: 'Закрытую или отменённую заявку нельзя переназначить.',
      same_consultant: 'Заявка уже назначена этому консультанту.',
      stale: 'Назначение уже изменилось. Обновите страницу.',
    };
    setFlash(req, 'error', messages[result.code] ?? 'Не удалось переназначить заявку.');
    return res.redirect(`/admin/requests/${req.params.id}`);
  }

  setFlash(
    req,
    'success',
    `Заявка №${result.request.number} назначена консультанту ${result.consultant.lastName} ${result.consultant.firstName}.`,
  );
  return res.redirect(`/admin/requests/${result.request.id}`);
}

export async function adminCancelRequest(req, res) {
  if (!isUuid(req.params.id)) {
    return invalidId(req, res, '/admin/requests');
  }

  const result = await changeRequestStatus({
    requestId: req.params.id,
    actor: req.user,
    targetStatus: 'CANCELLED',
    comment: typeof req.body?.comment === 'string' ? req.body.comment.trim() : '',
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    const messages = {
      not_found: 'Заявка не найдена.',
      invalid_transition: 'Заявка уже закрыта или отменена.',
      forbidden_transition: 'Недостаточно прав для отмены заявки.',
      stale: 'Статус заявки уже изменился. Обновите страницу.',
    };
    setFlash(req, 'error', messages[result.code] ?? 'Не удалось отменить заявку.');
    return res.redirect(`/admin/requests/${req.params.id}`);
  }

  setFlash(req, 'success', `Заявка №${result.request.number} отменена.`);
  return res.redirect(`/admin/requests/${result.request.id}`);
}

