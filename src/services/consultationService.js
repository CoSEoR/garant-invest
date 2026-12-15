import prisma from '../config/database.js';
import config from '../config/env.js';
import {
  consultationFormatLabel,
  formatPrice,
  isRefundEligible,
  parseZonedDateTime,
} from '../utils/consultation.js';
import { sanitizeTimezone } from '../utils/timezone.js';
import { recordAudit } from './auditService.js';
import {
  enqueueNotification,
  makeIdempotencyKey,
} from './notificationService.js';

const APP_URL = config.appUrl.replace(/\/$/, '');

function clientConsultationLink(consultationId) {
  return `${APP_URL}/client/consultations/${consultationId}`;
}

function consultantConsultationLink(consultationId) {
  return `${APP_URL}/consultant/consultations/${consultationId}`;
}

function consultantName(consultant) {
  if (!consultant) {
    return null;
  }
  return `${consultant.lastName} ${consultant.firstName}`.trim();
}

function consultationEmailPayload(consultation, timezone, extra = {}) {
  return {
    timezone: sanitizeTimezone(timezone),
    startAt: consultation.startAt.toISOString(),
    endAt: consultation.endAt.toISOString(),
    consultantName: consultantName(consultation.consultant),
    serviceTitle: consultation.serviceTitle ?? null,
    formatLabel: consultationFormatLabel(consultation.format),
    placeName: consultation.placeName ?? null,
    locationDetails: consultation.locationDetails ?? null,
    price: formatPrice(consultation.price),
    clientNote: consultation.clientNote ?? null,
    ...extra,
  };
}

function mapCreationError(error) {
  const text = `${error?.code ?? ''} ${error?.message ?? ''} ${JSON.stringify(error?.meta ?? {})}`;

  if (
    text.includes('consultations_no_overlapping_scheduled') ||
    text.includes('no_overlapping') ||
    error?.code === 'P2004'
  ) {
    return { ok: false, code: 'schedule_conflict' };
  }

  if (
    text.includes('consultations_one_introductory_per_request_key') ||
    text.includes('one_introductory') ||
    (error?.code === 'P2002' && text.includes('request_id'))
  ) {
    return { ok: false, code: 'introductory_exists' };
  }

  return null;
}

async function loadRequestForCreation(tx, requestId, actor) {
  const request = await tx.request.findUnique({
    where: { id: requestId },
    include: {
      client: true,
      consultant: true,
      service: true,
    },
  });

  if (!request) {
    return { ok: false, code: 'not_found' };
  }
  if (actor.role !== 'CONSULTANT' || request.consultantId !== actor.id) {
    return { ok: false, code: 'not_owner' };
  }
  if (['CLOSED', 'CANCELLED'].includes(request.status)) {
    return { ok: false, code: 'request_terminal' };
  }

  return { ok: true, request };
}

async function loadPlace(tx, placeId) {
  const place = await tx.place.findFirst({
    where: { id: placeId, isActive: true },
  });

  return place ?? null;
}

async function findConflictingConsultantIds(tx, consultantIds, startAt, endAt) {
  if (consultantIds.length === 0) {
    return new Set();
  }

  const conflicts = await tx.consultation.findMany({
    where: {
      consultantId: { in: consultantIds },
      status: 'SCHEDULED',
      startAt: { lt: endAt },
      endAt: { gt: startAt },
    },
    select: { consultantId: true },
  });

  return new Set(conflicts.map((item) => item.consultantId));
}

async function pickRandomAvailableConsultant(tx, startAt, endAt) {
  const candidates = await tx.user.findMany({
    where: {
      role: 'CONSULTANT',
      status: 'ACTIVE',
      isAvailable: true,
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      middleName: true,
      email: true,
      timezone: true,
      role: true,
      status: true,
      isAvailable: true,
    },
  });

  if (candidates.length === 0) {
    return null;
  }

  const conflicts = await findConflictingConsultantIds(
    tx,
    candidates.map((candidate) => candidate.id),
    startAt,
    endAt,
  );
  const free = candidates.filter((candidate) => !conflicts.has(candidate.id));

  if (free.length === 0) {
    return null;
  }

  return free[Math.floor(Math.random() * free.length)];
}

function buildBaseConsultationData({ request, actor, place, startAt, endAt, data }) {
  return {
    requestId: request.id,
    clientId: request.clientId,
    createdById: actor.id,
    serviceId: request.serviceId,
    placeId: place.id,
    serviceTitle: request.service?.title ?? null,
    format: place.format,
    placeName: place.name,
    locationDetails: data.locationDetails.trim(),
    clientNote: data.clientNote || null,
    durationMinutes: data.durationMinutes,
    startAt,
    endAt,
  };
}

/**
 * Вводная консультация: всегда бесплатная, создаётся консультантом-владельцем
 * заявки и назначается ему же. Одна вводная на заявку контролируется
 * серверной проверкой и частичным уникальным индексом БД.
 */
export async function createIntroductoryConsultation({
  requestId,
  actor,
  data,
  ipAddress = null,
}) {
  const timezone = sanitizeTimezone(actor.timezone);
  const startAt = parseZonedDateTime(data.date, data.time, timezone);
  const durationMinutes = Number(data.durationMinutes);

  if (!startAt) {
    return { ok: false, code: 'invalid_datetime' };
  }
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return { ok: false, code: 'invalid_duration' };
  }
  if (startAt.getTime() <= Date.now()) {
    return { ok: false, code: 'past_datetime' };
  }

  const endAt = new Date(startAt.getTime() + durationMinutes * 60 * 1000);

  try {
    return await prisma.$transaction(async (tx) => {
      const loaded = await loadRequestForCreation(tx, requestId, actor);
      if (!loaded.ok) {
        return loaded;
      }
      const { request } = loaded;

      const existing = await tx.consultation.findFirst({
        where: { requestId, type: 'INTRODUCTORY' },
        select: { id: true },
      });
      if (existing) {
        return { ok: false, code: 'introductory_exists' };
      }

      const place = await loadPlace(tx, data.placeId);
      if (!place) {
        return { ok: false, code: 'invalid_place' };
      }

      const conflicts = await findConflictingConsultantIds(
        tx,
        [actor.id],
        startAt,
        endAt,
      );
      if (conflicts.has(actor.id)) {
        return { ok: false, code: 'schedule_conflict' };
      }

      const consultation = await tx.consultation.create({
        data: {
          ...buildBaseConsultationData({
            request,
            actor,
            place,
            startAt,
            endAt,
            data,
          }),
          consultantId: actor.id,
          type: 'INTRODUCTORY',
          status: 'SCHEDULED',
          paymentStatus: 'NOT_REQUIRED',
          price: '0.00',
          currency: 'RUB',
          requiresCurrentConsultant: false,
        },
        include: { consultant: true },
      });

      await recordAudit(
        {
          actorId: actor.id,
          action: 'consultation.created',
          entityType: 'Consultation',
          entityId: consultation.id,
          metadata: {
            requestId,
            type: consultation.type,
            consultantId: consultation.consultantId,
            startAt: consultation.startAt.toISOString(),
            placeId: place.id,
          },
          ipAddress,
        },
        tx,
      );

      await enqueueNotification(tx, {
        event: 'CONSULTATION_CREATED',
        recipient: request.client,
        payload: consultationEmailPayload(consultation, request.client.timezone, {
          link: clientConsultationLink(consultation.id),
        }),
        idempotencyKey: makeIdempotencyKey('consultation-created', consultation.id),
      });

      return { ok: true, consultation, request };
    });
  } catch (error) {
    const mapped = mapCreationError(error);
    if (mapped) {
      return mapped;
    }
    throw error;
  }
}

/**
 * Повторная консультация. Место, формат и стоимость сохраняются снимком.
 * Без флага «нужен именно я» выбирается случайный активный доступный
 * консультант без пересечения расписания.
 */
export async function createFollowUpConsultation({
  requestId,
  actor,
  data,
  ipAddress = null,
}) {
  const timezone = sanitizeTimezone(actor.timezone);
  const startAt = parseZonedDateTime(data.date, data.time, timezone);
  const durationMinutes = Number(data.durationMinutes);

  if (!startAt) {
    return { ok: false, code: 'invalid_datetime' };
  }
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return { ok: false, code: 'invalid_duration' };
  }
  if (startAt.getTime() <= Date.now()) {
    return { ok: false, code: 'past_datetime' };
  }

  const endAt = new Date(startAt.getTime() + durationMinutes * 60 * 1000);

  try {
    return await prisma.$transaction(async (tx) => {
      const loaded = await loadRequestForCreation(tx, requestId, actor);
      if (!loaded.ok) {
        return loaded;
      }
      const { request } = loaded;

      const place = await loadPlace(tx, data.placeId);
      if (!place) {
        return { ok: false, code: 'invalid_place' };
      }

      const requestedPrice =
        data.price === undefined || data.price === null
          ? Number(request.service?.price ?? 0)
          : Number(data.price);

      if (!Number.isFinite(requestedPrice) || requestedPrice < 0) {
        return { ok: false, code: 'invalid_price' };
      }

      let consultant;
      const requiresCurrentConsultant = Boolean(data.requiresCurrentConsultant);

      if (requiresCurrentConsultant) {
        const current = await tx.user.findUnique({ where: { id: actor.id } });
        if (!current || current.role !== 'CONSULTANT' || current.status !== 'ACTIVE') {
          return { ok: false, code: 'current_unavailable' };
        }
        if (!current.isAvailable) {
          return { ok: false, code: 'current_unavailable' };
        }

        const conflicts = await findConflictingConsultantIds(
          tx,
          [current.id],
          startAt,
          endAt,
        );
        if (conflicts.has(current.id)) {
          return { ok: false, code: 'current_schedule_conflict' };
        }

        consultant = current;
      } else {
        consultant = await pickRandomAvailableConsultant(tx, startAt, endAt);
        if (!consultant) {
          return { ok: false, code: 'no_consultants' };
        }
      }

      const consultation = await tx.consultation.create({
        data: {
          ...buildBaseConsultationData({
            request,
            actor,
            place,
            startAt,
            endAt,
            data,
          }),
          consultantId: consultant.id,
          type: 'FOLLOW_UP',
          status: 'SCHEDULED',
          paymentStatus: requestedPrice > 0 ? 'PENDING' : 'NOT_REQUIRED',
          price: requestedPrice.toFixed(2),
          currency: 'RUB',
          requiresCurrentConsultant,
        },
        include: { consultant: true },
      });

      await recordAudit(
        {
          actorId: actor.id,
          action: 'consultation.created',
          entityType: 'Consultation',
          entityId: consultation.id,
          metadata: {
            requestId,
            type: consultation.type,
            consultantId: consultation.consultantId,
            requiresCurrentConsultant,
            startAt: consultation.startAt.toISOString(),
            placeId: place.id,
            price: consultation.price.toString(),
          },
          ipAddress,
        },
        tx,
      );

      await enqueueNotification(tx, {
        event: 'CONSULTATION_CREATED',
        recipient: request.client,
        payload: consultationEmailPayload(consultation, request.client.timezone, {
          link: clientConsultationLink(consultation.id),
        }),
        idempotencyKey: makeIdempotencyKey('consultation-created', consultation.id),
      });

      if (consultation.consultantId !== actor.id) {
        await enqueueNotification(tx, {
          event: 'CONSULTATION_ASSIGNED',
          recipient: consultant,
          payload: consultationEmailPayload(consultation, consultant.timezone, {
            clientName: `${request.lastName} ${request.firstName}`.trim(),
            link: consultantConsultationLink(consultation.id),
          }),
          idempotencyKey: makeIdempotencyKey(
            'consultation-assigned',
            `${consultation.id}:${consultant.id}`,
          ),
        });
      }

      return { ok: true, consultation, request, consultant };
    });
  } catch (error) {
    const mapped = mapCreationError(error);
    if (mapped) {
      return mapped;
    }
    throw error;
  }
}

async function loadAccessibleConsultation(tx, consultationId, actor, { allowAdmin = true } = {}) {
  const consultation = await tx.consultation.findUnique({
    where: { id: consultationId },
    include: {
      client: true,
      consultant: true,
      request: true,
    },
  });

  if (!consultation) {
    return { ok: false, code: 'not_found' };
  }
  if (allowAdmin && actor.role === 'ADMIN') {
    return { ok: true, consultation };
  }
  if (actor.role === 'CONSULTANT' && consultation.consultantId === actor.id) {
    return { ok: true, consultation };
  }

  return { ok: false, code: 'forbidden' };
}

function statusChangeData(status, actor, reason) {
  const now = new Date();

  if (status === 'COMPLETED') {
    return { status, completedAt: now };
  }
  if (status === 'CANCELLED_BY_CONSULTANT') {
    return {
      status,
      cancelledAt: now,
      cancelledById: actor.id,
      cancellationReason: reason,
    };
  }
  if (status === 'NO_SHOW') {
    return { status, noShowReason: reason };
  }
  return { status };
}

/**
 * Имитация возврата оплаты: в демо-режиме реальные средства не переводятся,
 * меняется только статус. Вызывается внутри транзакции отмены консультации.
 */
async function refundPaidConsultation(tx, consultation, { actorId, ipAddress = null, reason = null }) {
  if (consultation.paymentStatus !== 'PAID') {
    return null;
  }

  const refundedAt = new Date();

  const updated = await tx.consultation.updateMany({
    where: { id: consultation.id, paymentStatus: 'PAID' },
    data: { paymentStatus: 'REFUNDED' },
  });
  if (updated.count !== 1) {
    return null;
  }

  await tx.payment.updateMany({
    where: { consultationId: consultation.id, status: 'PAID' },
    data: { status: 'REFUNDED', refundedAt },
  });

  await recordAudit(
    {
      actorId,
      action: 'payment.refunded',
      entityType: 'Consultation',
      entityId: consultation.id,
      metadata: {
        consultationId: consultation.id,
        amount: formatPrice(consultation.price),
        reason: reason || null,
        mode: 'simulated',
      },
      ipAddress,
    },
    tx,
  );

  return { refundedAt, amount: consultation.price };
}

async function enqueueRefundNotification(tx, consultation, refund) {
  if (!refund) {
    return;
  }

  await enqueueNotification(tx, {
    event: 'PAYMENT_REFUNDED',
    recipient: consultation.client,
    payload: {
      consultationNumber: consultation.request?.number ?? null,
      amount: formatPrice(refund.amount),
      refundedAt: refund.refundedAt.toISOString(),
      link: clientConsultationLink(consultation.id),
    },
    idempotencyKey: makeIdempotencyKey('payment-refunded', consultation.id),
  });
}

async function changeStatus({
  consultationId,
  actor,
  status,
  reason = null,
  ipAddress = null,
}) {
  return prisma.$transaction(async (tx) => {
    const loaded = await loadAccessibleConsultation(tx, consultationId, actor, {
      allowAdmin: false,
    });
    if (!loaded.ok) {
      return loaded;
    }
    const { consultation } = loaded;

    if (consultation.status !== 'SCHEDULED') {
      return { ok: false, code: 'invalid_status' };
    }
    if (status === 'COMPLETED' && Date.now() < consultation.startAt.getTime()) {
      return { ok: false, code: 'not_started' };
    }

    const updated = await tx.consultation.updateMany({
      where: { id: consultationId, status: 'SCHEDULED' },
      data: statusChangeData(status, actor, reason),
    });
    if (updated.count !== 1) {
      return { ok: false, code: 'stale' };
    }

    let refund = null;
    if (status === 'CANCELLED_BY_CONSULTANT') {
      refund = await refundPaidConsultation(tx, consultation, {
        actorId: actor.id,
        ipAddress,
        reason,
      });
    }

    const result = await tx.consultation.findUnique({
      where: { id: consultationId },
      include: { consultant: true },
    });

    await recordAudit(
      {
        actorId: actor.id,
        action: 'consultation.status_changed',
        entityType: 'Consultation',
        entityId: consultationId,
        metadata: {
          from: consultation.status,
          to: status,
          reason: reason || null,
          initiator: 'CONSULTANT',
          refunded: Boolean(refund),
        },
        ipAddress,
      },
      tx,
    );

    if (status === 'COMPLETED') {
      await enqueueNotification(tx, {
        event: 'CONSULTATION_COMPLETED',
        recipient: consultation.client,
        payload: consultationEmailPayload(result, consultation.client.timezone),
        idempotencyKey: makeIdempotencyKey('consultation-completed', consultationId),
      });
    }

    if (status === 'NO_SHOW') {
      await enqueueNotification(tx, {
        event: 'CONSULTATION_NO_SHOW',
        recipient: consultation.client,
        payload: consultationEmailPayload(result, consultation.client.timezone, {
          reason,
          link: clientConsultationLink(consultationId),
        }),
        idempotencyKey: makeIdempotencyKey('consultation-no-show', consultationId),
      });
    }

    if (status === 'CANCELLED_BY_CONSULTANT') {
      await enqueueNotification(tx, {
        event: 'CONSULTATION_CANCELLED',
        recipient: consultation.client,
        payload: consultationEmailPayload(result, consultation.client.timezone, {
          cancelledByLabel: 'Консультант',
          cancellationReason: reason,
          refunded: Boolean(refund),
          link: clientConsultationLink(consultationId),
        }),
        idempotencyKey: makeIdempotencyKey('consultation-cancelled', `${consultationId}:client`),
      });

      await enqueueNotification(tx, {
        event: 'CONSULTATION_CANCELLED',
        recipient: consultation.consultant,
        payload: consultationEmailPayload(result, consultation.consultant.timezone, {
          cancelledByLabel: 'Консультант',
          cancellationReason: reason,
          refunded: Boolean(refund),
          link: consultantConsultationLink(consultationId),
        }),
        idempotencyKey: makeIdempotencyKey('consultation-cancelled', `${consultationId}:consultant`),
      });

      await enqueueRefundNotification(tx, consultation, refund);
    }

    return { ok: true, consultation: result, refunded: Boolean(refund) };
  });
}

export async function completeConsultation({ consultationId, actor, ipAddress = null }) {
  return changeStatus({
    consultationId,
    actor,
    status: 'COMPLETED',
    ipAddress,
  });
}

export async function cancelConsultation({
  consultationId,
  actor,
  reason,
  ipAddress = null,
}) {
  return changeStatus({
    consultationId,
    actor,
    status: 'CANCELLED_BY_CONSULTANT',
    reason,
    ipAddress,
  });
}

export async function markConsultationNoShow({
  consultationId,
  actor,
  reason,
  ipAddress = null,
}) {
  return changeStatus({
    consultationId,
    actor,
    status: 'NO_SHOW',
    reason,
    ipAddress,
  });
}

/**
 * Отмена консультации клиентом.
 *
 * Правила §2.5 и §5.3:
 * - отменить можно только свою запланированную консультацию до её начала;
 * - инициатор, время и причина отмены сохраняются;
 * - если оплата была произведена и до начала больше 24 часов, оплата
 *   переводится в статус «Возвращена» (в демо-режиме — имитация);
 * - при отмене за 24 часа и менее возврат не выполняется.
 */
export async function cancelConsultationByClient({
  consultationId,
  clientId,
  reason = '',
  ipAddress = null,
}) {
  return prisma.$transaction(async (tx) => {
    const consultation = await tx.consultation.findUnique({
      where: { id: consultationId },
      include: {
        client: true,
        consultant: true,
        request: true,
      },
    });

    if (!consultation || consultation.clientId !== clientId) {
      return { ok: false, code: 'not_found' };
    }
    if (consultation.status !== 'SCHEDULED') {
      return { ok: false, code: 'invalid_status' };
    }

    const now = new Date();
    if (consultation.startAt.getTime() <= now.getTime()) {
      return { ok: false, code: 'already_started' };
    }

    const normalizedReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
    const shouldRefund = isRefundEligible(consultation, now);

    const updated = await tx.consultation.updateMany({
      where: { id: consultationId, status: 'SCHEDULED' },
      data: {
        status: 'CANCELLED_BY_CLIENT',
        cancelledAt: now,
        cancelledById: clientId,
        cancellationReason: normalizedReason,
      },
    });
    if (updated.count !== 1) {
      return { ok: false, code: 'stale' };
    }

    const refund = shouldRefund
      ? await refundPaidConsultation(tx, consultation, {
          actorId: clientId,
          ipAddress,
          reason: normalizedReason,
        })
      : null;

    const result = await tx.consultation.findUnique({
      where: { id: consultationId },
      include: { consultant: true },
    });

    await recordAudit(
      {
        actorId: clientId,
        action: 'consultation.status_changed',
        entityType: 'Consultation',
        entityId: consultationId,
        metadata: {
          from: consultation.status,
          to: 'CANCELLED_BY_CLIENT',
          reason: normalizedReason,
          initiator: 'CLIENT',
          refunded: Boolean(refund),
        },
        ipAddress,
      },
      tx,
    );

    await enqueueNotification(tx, {
      event: 'CONSULTATION_CANCELLED',
      recipient: consultation.client,
      payload: consultationEmailPayload(result, consultation.client.timezone, {
        cancelledByLabel: 'Клиент',
        cancellationReason: normalizedReason,
        refunded: Boolean(refund),
        link: clientConsultationLink(consultationId),
      }),
      idempotencyKey: makeIdempotencyKey('consultation-cancelled', `${consultationId}:client`),
    });

    await enqueueNotification(tx, {
      event: 'CONSULTATION_CANCELLED',
      recipient: consultation.consultant,
      payload: consultationEmailPayload(result, consultation.consultant.timezone, {
        cancelledByLabel: 'Клиент',
        cancellationReason: normalizedReason,
        refunded: Boolean(refund),
        link: consultantConsultationLink(consultationId),
      }),
      idempotencyKey: makeIdempotencyKey('consultation-cancelled', `${consultationId}:consultant`),
    });

    await enqueueRefundNotification(tx, consultation, refund);

    return { ok: true, consultation: result, refunded: Boolean(refund) };
  });
}

export async function setConsultantAvailability({
  consultantId,
  isAvailable,
  actorId,
  ipAddress = null,
}) {
  if (typeof isAvailable !== 'boolean') {
    return { ok: false, code: 'invalid_value' };
  }

  const user = await prisma.user.findUnique({ where: { id: consultantId } });
  if (!user || user.role !== 'CONSULTANT') {
    return { ok: false, code: 'not_found' };
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: consultantId },
      data: { isAvailable },
    });

    await recordAudit(
      {
        actorId,
        action: 'consultant.availability_changed',
        entityType: 'User',
        entityId: consultantId,
        metadata: { previous: user.isAvailable, current: isAvailable },
        ipAddress,
      },
      tx,
    );

    return { ok: true, user: updated };
  });
}

async function loadNoteForModeration(tx, noteId, actor) {
  const note = await tx.consultantNote.findUnique({
    where: { id: noteId },
    include: {
      consultation: {
        include: { client: true, consultant: true, request: true },
      },
      author: true,
    },
  });

  if (!note) {
    return { ok: false, code: 'not_found' };
  }
  if (actor.role === 'ADMIN' || note.authorId === actor.id) {
    return { ok: true, note };
  }

  return { ok: false, code: 'forbidden' };
}

export async function addConsultationNote({
  consultationId,
  actor,
  body,
  ipAddress = null,
}) {
  return prisma.$transaction(async (tx) => {
    const loaded = await loadAccessibleConsultation(tx, consultationId, actor, {
      allowAdmin: true,
    });
    if (!loaded.ok) {
      return loaded;
    }

    const note = await tx.consultantNote.create({
      data: {
        consultationId,
        authorId: actor.id,
        body,
      },
      include: { author: true },
    });

    await recordAudit(
      {
        actorId: actor.id,
        action: 'consultation.note_created',
        entityType: 'Consultation',
        entityId: consultationId,
        metadata: { noteId: note.id },
        ipAddress,
      },
      tx,
    );

    return { ok: true, note };
  });
}

export async function updateConsultationNote({
  noteId,
  actor,
  body,
  ipAddress = null,
}) {
  return prisma.$transaction(async (tx) => {
    const loaded = await loadNoteForModeration(tx, noteId, actor);
    if (!loaded.ok) {
      return loaded;
    }

    const note = await tx.consultantNote.update({
      where: { id: noteId },
      data: { body },
      include: { author: true },
    });

    await recordAudit(
      {
        actorId: actor.id,
        action: 'consultation.note_updated',
        entityType: 'Consultation',
        entityId: note.consultationId,
        metadata: { noteId },
        ipAddress,
      },
      tx,
    );

    return { ok: true, note };
  });
}

export async function deleteConsultationNote({
  noteId,
  actor,
  ipAddress = null,
}) {
  return prisma.$transaction(async (tx) => {
    const loaded = await loadNoteForModeration(tx, noteId, actor);
    if (!loaded.ok) {
      return loaded;
    }

    await tx.consultantNote.delete({ where: { id: noteId } });

    await recordAudit(
      {
        actorId: actor.id,
        action: 'consultation.note_deleted',
        entityType: 'Consultation',
        entityId: loaded.note.consultationId,
        metadata: { noteId },
        ipAddress,
      },
      tx,
    );

    return { ok: true };
  });
}

export default {
  createIntroductoryConsultation,
  createFollowUpConsultation,
  completeConsultation,
  cancelConsultation,
  cancelConsultationByClient,
  markConsultationNoShow,
  setConsultantAvailability,
  addConsultationNote,
  updateConsultationNote,
  deleteConsultationNote,
};
