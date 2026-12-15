import { clientIp } from '../utils/http.js';
import { isUuid } from '../utils/normalize.js';
import { parsePage } from '../utils/pagination.js';
import { formatZodError } from '../validators/format.js';
import {
  followUpConsultationSchema,
  introductoryConsultationSchema,
  consultationReasonSchema,
  clientCancellationSchema,
  consultationNoteSchema,
} from '../validators/consultation.js';
import { canCancelConsultation, isRefundEligible } from '../utils/consultation.js';
import { setFlash } from '../middleware/flash.js';
import { getConsultantRequest } from '../services/requestQueryService.js';
import {
  getAdminConsultation,
  getClientConsultation,
  getConsultantConsultation,
  listActivePlaces,
  listAdminConsultations,
  listClientConsultations,
  listConsultantConsultations,
} from '../services/consultationQueryService.js';
import {
  addConsultationNote,
  cancelConsultation,
  cancelConsultationByClient,
  completeConsultation,
  createFollowUpConsultation,
  createIntroductoryConsultation,
  deleteConsultationNote,
  markConsultationNoShow,
  setConsultantAvailability,
  updateConsultationNote,
} from '../services/consultationService.js';

const CONSULTATION_VIEW_KEYS = ['upcoming', 'completed', 'cancelled', 'no_show', 'all'];

const CREATE_ERRORS = {
  not_found: 'Заявка не найдена.',
  not_owner: 'Заявка назначена другому консультанту.',
  request_terminal: 'По закрытой или отменённой заявке нельзя создавать консультации.',
  invalid_datetime: 'Укажите корректные дату и время.',
  past_datetime: 'Нельзя создать консультацию на прошедшее время.',
  invalid_duration: 'Укажите корректную продолжительность.',
  invalid_place: 'Выбранное место проведения недоступно.',
  introductory_exists: 'По этой заявке уже создана вводная консультация.',
  schedule_conflict: 'В это время у консультанта уже есть консультация. Выберите другое время.',
  current_unavailable:
    'Вы сейчас недоступны для новых назначений. Включите доступность или создайте консультацию без флага «нужен именно я».',
  current_schedule_conflict:
    'У вас пересечение по расписанию. Выберите другое время или создайте консультацию с другим специалистом.',
  no_consultants:
    'Нет доступных консультантов без пересечения по расписанию. Согласуйте другое время.',
  invalid_price: 'Укажите корректную стоимость.',
  stale: 'Запись уже изменилась. Обновите страницу.',
};

const ACTION_ERRORS = {
  not_found: 'Консультация не найдена.',
  forbidden: 'Нет доступа к этой консультации.',
  invalid_status: 'Действие доступно только для запланированной консультации.',
  not_started: 'Завершить консультацию можно только после её начала.',
  stale: 'Статус консультации уже изменился. Обновите страницу.',
};

function renderNotFound(res) {
  return res.status(404).render('public/404', {
    title: 'Не найдено',
  });
}

function normalizeView(value) {
  const view = typeof value === 'string' ? value : '';
  return CONSULTATION_VIEW_KEYS.includes(view) ? view : 'upcoming';
}

function defaultForm(request, type) {
  return {
    date: '',
    time: '',
    durationMinutes: 60,
    placeId: '',
    locationDetails: '',
    clientNote: '',
    price:
      type === 'FOLLOW_UP' && request.service
        ? Number(request.service.price).toFixed(2)
        : '',
    requiresCurrentConsultant: false,
  };
}

async function loadCreationContext(req, type) {
  const request = await getConsultantRequest({
    requestId: req.params.requestId,
    consultantId: req.user.id,
  });
  if (!request) {
    return null;
  }

  const places = await listActivePlaces();
  const hasIntroductory = request.consultations.some(
    (consultation) => consultation.type === 'INTRODUCTORY',
  );

  return { request, places, hasIntroductory, type };
}

async function renderCreationForm(req, res, {
  type,
  form,
  error = null,
  status = 200,
} = {}) {
  const context = await loadCreationContext(req, type);
  if (!context) {
    return renderNotFound(res);
  }

  if (type === 'INTRODUCTORY' && context.hasIntroductory && !error) {
    setFlash(req, 'error', CREATE_ERRORS.introductory_exists);
    return res.redirect(`/consultant/requests/${context.request.id}`);
  }

  return res.status(status).render('consultant/consultation-form', {
    title: type === 'INTRODUCTORY' ? 'Вводная консультация' : 'Повторная консультация',
    request: context.request,
    places: context.places,
    type,
    hasIntroductory: context.hasIntroductory,
    form: form ?? defaultForm(context.request, type),
    error,
  });
}

export async function showConsultationForm(req, res) {
  if (!isUuid(req.params.requestId)) {
    return renderNotFound(res);
  }

  const type = req.query.type === 'follow-up' ? 'FOLLOW_UP' : 'INTRODUCTORY';
  return renderCreationForm(req, res, { type });
}

export async function createIntroductory(req, res) {
  if (!isUuid(req.params.requestId)) {
    return renderNotFound(res);
  }

  const parsed = introductoryConsultationSchema.safeParse(req.body);
  if (!parsed.success) {
    return renderCreationForm(req, res, {
      type: 'INTRODUCTORY',
      form: req.body,
      error: formatZodError(parsed.error),
      status: 422,
    });
  }

  const result = await createIntroductoryConsultation({
    requestId: req.params.requestId,
    actor: req.user,
    data: parsed.data,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    if (['not_found', 'not_owner'].includes(result.code)) {
      return renderNotFound(res);
    }
    if (result.code === 'introductory_exists') {
      setFlash(req, 'error', CREATE_ERRORS[result.code]);
      return res.redirect(`/consultant/requests/${req.params.requestId}`);
    }
    return renderCreationForm(req, res, {
      type: 'INTRODUCTORY',
      form: req.body,
      error: CREATE_ERRORS[result.code] ?? 'Не удалось создать консультацию.',
      status: 422,
    });
  }

  setFlash(req, 'success', 'Вводная консультация создана. Клиент получил уведомление.');
  return res.redirect(`/consultant/consultations/${result.consultation.id}`);
}

export async function createFollowUp(req, res) {
  if (!isUuid(req.params.requestId)) {
    return renderNotFound(res);
  }

  const parsed = followUpConsultationSchema.safeParse(req.body);
  if (!parsed.success) {
    return renderCreationForm(req, res, {
      type: 'FOLLOW_UP',
      form: req.body,
      error: formatZodError(parsed.error),
      status: 422,
    });
  }

  const result = await createFollowUpConsultation({
    requestId: req.params.requestId,
    actor: req.user,
    data: parsed.data,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    if (['not_found', 'not_owner'].includes(result.code)) {
      return renderNotFound(res);
    }
    return renderCreationForm(req, res, {
      type: 'FOLLOW_UP',
      form: req.body,
      error: CREATE_ERRORS[result.code] ?? 'Не удалось создать консультацию.',
      status: 422,
    });
  }

  setFlash(req, 'success', 'Повторная консультация создана. Клиент получил уведомление.');
  return res.redirect(`/consultant/consultations/${result.consultation.id}`);
}

export async function consultantConsultations(req, res) {
  const view = normalizeView(req.query.view);
  const page = parsePage(req.query.page);
  const { items, pagination } = await listConsultantConsultations({
    consultantId: req.user.id,
    view,
    page,
    pageSize: 10,
  });

  return res.render('consultant/consultations', {
    title: 'Консультации',
    consultations: items,
    pagination,
    view,
  });
}

export async function consultantConsultationDetail(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const consultation = await getConsultantConsultation({
    consultationId: req.params.id,
    consultantId: req.user.id,
  });

  if (!consultation) {
    return renderNotFound(res);
  }

  return res.render('consultant/consultation-detail', {
    title: 'Консультация',
    consultation,
  });
}

async function runStatusAction(req, res, action, successMessage) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const result = await action();
  if (!result.ok) {
    setFlash(req, 'error', ACTION_ERRORS[result.code] ?? 'Не удалось изменить консультацию.');
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  setFlash(req, 'success', successMessage);
  return res.redirect(`/consultant/consultations/${req.params.id}`);
}

export async function completeConsultationAction(req, res) {
  return runStatusAction(
    req,
    res,
    () =>
      completeConsultation({
        consultationId: req.params.id,
        actor: req.user,
        ipAddress: clientIp(req),
      }),
    'Консультация завершена.',
  );
}

export async function cancelConsultationAction(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const parsed = consultationReasonSchema.safeParse(req.body);
  if (!parsed.success) {
    setFlash(req, 'error', formatZodError(parsed.error));
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  return runStatusAction(
    req,
    res,
    () =>
      cancelConsultation({
        consultationId: req.params.id,
        actor: req.user,
        reason: parsed.data.reason,
        ipAddress: clientIp(req),
      }),
    'Консультация отменена. Клиент получил уведомление.',
  );
}

export async function noShowConsultationAction(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const parsed = consultationReasonSchema.safeParse(req.body);
  if (!parsed.success) {
    setFlash(req, 'error', formatZodError(parsed.error));
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  return runStatusAction(
    req,
    res,
    () =>
      markConsultationNoShow({
        consultationId: req.params.id,
        actor: req.user,
        reason: parsed.data.reason,
        ipAddress: clientIp(req),
      }),
    'Консультация отмечена как несостоявшаяся.',
  );
}

export async function setAvailability(req, res) {
  const isAvailable = ['1', 'on', 'true'].includes(String(req.body?.isAvailable ?? ''));

  const result = await setConsultantAvailability({
    consultantId: req.user.id,
    isAvailable,
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    setFlash(req, 'error', 'Не удалось изменить доступность.');
    return res.redirect('/consultant');
  }

  setFlash(
    req,
    'success',
    isAvailable
      ? 'Доступность включена. Вы участвуете в автоматическом распределении.'
      : 'Доступность выключена. Новые заявки автоматически не назначаются.',
  );
  return res.redirect('/consultant');
}

export async function addNote(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const parsed = consultationNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    setFlash(req, 'error', formatZodError(parsed.error));
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  const result = await addConsultationNote({
    consultationId: req.params.id,
    actor: req.user,
    body: parsed.data.body,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    setFlash(req, 'error', ACTION_ERRORS[result.code] ?? 'Не удалось добавить заметку.');
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  setFlash(req, 'success', 'Заметка добавлена.');
  return res.redirect(`/consultant/consultations/${req.params.id}`);
}

export async function updateNote(req, res) {
  if (!isUuid(req.params.id) || !isUuid(req.params.noteId)) {
    return renderNotFound(res);
  }

  const parsed = consultationNoteSchema.safeParse(req.body);
  if (!parsed.success) {
    setFlash(req, 'error', formatZodError(parsed.error));
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  const result = await updateConsultationNote({
    noteId: req.params.noteId,
    actor: req.user,
    body: parsed.data.body,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    setFlash(req, 'error', ACTION_ERRORS[result.code] ?? 'Не удалось изменить заметку.');
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  setFlash(req, 'success', 'Заметка обновлена.');
  return res.redirect(`/consultant/consultations/${req.params.id}`);
}

export async function deleteNote(req, res) {
  if (!isUuid(req.params.id) || !isUuid(req.params.noteId)) {
    return renderNotFound(res);
  }

  const result = await deleteConsultationNote({
    noteId: req.params.noteId,
    actor: req.user,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    setFlash(req, 'error', ACTION_ERRORS[result.code] ?? 'Не удалось удалить заметку.');
    return res.redirect(`/consultant/consultations/${req.params.id}`);
  }

  setFlash(req, 'success', 'Заметка удалена.');
  return res.redirect(`/consultant/consultations/${req.params.id}`);
}

export async function clientConsultations(req, res) {
  const view = normalizeView(req.query.view);
  const page = parsePage(req.query.page);
  const { items, pagination } = await listClientConsultations({
    clientId: req.user.id,
    view,
    page,
    pageSize: 10,
  });

  return res.render('client/consultations', {
    title: 'Консультации',
    consultations: items,
    pagination,
    view,
  });
}

export async function adminConsultations(req, res) {
  const page = parsePage(req.query.page);
  const { items, pagination } = await listAdminConsultations({
    page,
    pageSize: 20,
  });

  return res.render('admin/consultations', {
    title: 'Консультации',
    consultations: items,
    pagination,
  });
}

export async function adminConsultationDetail(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const consultation = await getAdminConsultation({
    consultationId: req.params.id,
  });

  if (!consultation) {
    return renderNotFound(res);
  }

  return res.render('admin/consultation-detail', {
    title: 'Консультация',
    consultation,
  });
}

export async function clientConsultationDetail(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const consultation = await getClientConsultation({
    consultationId: req.params.id,
    clientId: req.user.id,
  });

  if (!consultation) {
    return renderNotFound(res);
  }

  const now = new Date();

  return res.render('client/consultation-detail', {
    title: 'Консультация',
    consultation,
    canCancel: canCancelConsultation(consultation, now),
    refundOnCancel: isRefundEligible(consultation, now),
  });
}

const CLIENT_CANCEL_ERRORS = {
  not_found: 'Консультация не найдена.',
  invalid_status: 'Завершённую, отменённую или несостоявшуюся консультацию нельзя отменить.',
  already_started: 'Консультация уже началась — отменить её нельзя.',
  stale: 'Статус консультации уже изменился. Обновите страницу.',
};

export async function clientCancelConsultationAction(req, res) {
  if (!isUuid(req.params.id)) {
    return renderNotFound(res);
  }

  const parsed = clientCancellationSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    setFlash(req, 'error', formatZodError(parsed.error));
    return res.redirect(`/client/consultations/${req.params.id}`);
  }

  const result = await cancelConsultationByClient({
    consultationId: req.params.id,
    clientId: req.user.id,
    reason: parsed.data.reason,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    if (result.code === 'not_found') {
      return renderNotFound(res);
    }
    setFlash(req, 'error', CLIENT_CANCEL_ERRORS[result.code] ?? 'Не удалось отменить консультацию.');
    return res.redirect(`/client/consultations/${req.params.id}`);
  }

  setFlash(
    req,
    'success',
    result.refunded
      ? 'Консультация отменена. Оплата переведена в статус «Возвращена». Консультант получил уведомление.'
      : 'Консультация отменена. Консультант получил уведомление.',
  );
  return res.redirect(`/client/consultations/${req.params.id}`);
}

export default {
  showConsultationForm,
  createIntroductory,
  createFollowUp,
  consultantConsultations,
  consultantConsultationDetail,
  completeConsultationAction,
  cancelConsultationAction,
  noShowConsultationAction,
  setAvailability,
  addNote,
  updateNote,
  deleteNote,
  adminConsultations,
  adminConsultationDetail,
  clientConsultations,
  clientConsultationDetail,
  clientCancelConsultationAction,
};
