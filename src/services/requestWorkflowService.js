import prisma from '../config/database.js';
import config from '../config/env.js';
import {
  canTransitionRequestStatus,
  isTerminalRequestStatus,
  requestStatusLabel,
} from '../utils/requestStatus.js';
import { recordAudit } from './auditService.js';
import {
  enqueueNotification,
  makeIdempotencyKey,
} from './notificationService.js';

function clientDashboardLink() {
  return `${config.appUrl.replace(/\/$/, '')}/client/requests`;
}

/**
 * Атомарное взятие заявки из очереди «Неназначенные».
 *
 * Обновление выполняется условным UPDATE ... WHERE consultant_id IS NULL,
 * поэтому при параллельных запросах назначение получит только один
 * консультант. Вместе с назначением в той же транзакции сохраняются
 * история, аудит и письмо консультанту.
 */
export async function takeRequestFromQueue({ requestId, consultant, ipAddress = null }) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.request.findUnique({
      where: { id: requestId },
      include: { service: { select: { title: true } } },
    });

    if (!request) {
      return { ok: false, code: 'not_found' };
    }

    if (request.consultantId || request.status !== 'NEW') {
      return { ok: false, code: 'already_taken' };
    }

    const now = new Date();
    const updated = await tx.request.updateMany({
      where: {
        id: requestId,
        consultantId: null,
        status: 'NEW',
      },
      data: {
        consultantId: consultant.id,
        status: 'ASSIGNED',
        assignedAt: now,
      },
    });

    if (updated.count !== 1) {
      return { ok: false, code: 'already_taken' };
    }

    const history = await tx.assignmentHistory.create({
      data: {
        requestId,
        fromConsultantId: null,
        toConsultantId: consultant.id,
        changedById: consultant.id,
        note: 'Взятие заявки из очереди «Неназначенные»',
      },
    });

    const assignedRequest = await tx.request.findUnique({
      where: { id: requestId },
      include: { service: { select: { title: true } } },
    });

    await recordAudit(
      {
        actorId: consultant.id,
        action: 'request.taken_from_queue',
        entityType: 'Request',
        entityId: requestId,
        metadata: {
          number: request.number,
          consultantId: consultant.id,
          assignmentId: history.id,
        },
        ipAddress,
      },
      tx,
    );

    await enqueueNotification(tx, {
      event: 'REQUEST_ASSIGNED',
      recipient: consultant,
      payload: {
        requestNumber: request.number,
        clientName: `${request.lastName} ${request.firstName}`.trim(),
        serviceTitle: request.service?.title ?? null,
        description: request.description,
        link: `${config.appUrl.replace(/\/$/, '')}/consultant/requests/${requestId}`,
      },
      idempotencyKey: makeIdempotencyKey(
        'request-assigned',
        `${requestId}:${consultant.id}:${history.id}`,
      ),
    });

    return { ok: true, request: assignedRequest };
  });
}

/**
 * Смена статуса заявки с серверной проверкой роли и допустимого перехода.
 *
 * Консультант может перевести только свою заявку ASSIGNED → IN_PROGRESS
 * и IN_PROGRESS → CLOSED. Администратор может отменить любую незакрытую
 * и неотменённую заявку.
 */
export async function changeRequestStatus({
  requestId,
  actor,
  targetStatus,
  comment = '',
  ipAddress = null,
}) {
  const request = await prisma.request.findUnique({
    where: { id: requestId },
    include: {
      client: true,
      consultant: true,
      service: { select: { title: true } },
    },
  });

  if (!request) {
    return { ok: false, code: 'not_found' };
  }

  if (actor.role === 'ADMIN') {
    if (targetStatus !== 'CANCELLED') {
      return { ok: false, code: 'forbidden_transition' };
    }
  } else if (actor.role === 'CONSULTANT') {
    if (request.consultantId !== actor.id) {
      return { ok: false, code: 'not_owner' };
    }
    if (!['IN_PROGRESS', 'CLOSED'].includes(targetStatus)) {
      return { ok: false, code: 'forbidden_transition' };
    }
  } else {
    return { ok: false, code: 'forbidden_transition' };
  }

  if (!canTransitionRequestStatus(request.status, targetStatus)) {
    return { ok: false, code: 'invalid_transition' };
  }

  const now = new Date();
  const data = { status: targetStatus };

  if (targetStatus === 'CLOSED') {
    data.closedAt = now;
  }
  if (targetStatus === 'CANCELLED') {
    data.cancelledAt = now;
  }

  return prisma.$transaction(async (tx) => {
    // Условное обновление защищает от гонки: если статус уже изменился,
    // переход отклоняется, а не перезаписывает чужое решение.
    const updated = await tx.request.updateMany({
      where: {
        id: requestId,
        status: request.status,
        ...(actor.role === 'CONSULTANT' ? { consultantId: actor.id } : {}),
      },
      data,
    });

    if (updated.count !== 1) {
      return { ok: false, code: 'stale' };
    }

    const result = await tx.request.findUnique({ where: { id: requestId } });

    await recordAudit(
      {
        actorId: actor.id,
        action: 'request.status_changed',
        entityType: 'Request',
        entityId: requestId,
        metadata: {
          number: request.number,
          from: request.status,
          to: targetStatus,
          comment: comment || null,
        },
        ipAddress,
      },
      tx,
    );

    await enqueueNotification(tx, {
      event: 'REQUEST_STATUS_CHANGED',
      recipient: request.client,
      payload: {
        requestNumber: request.number,
        status: targetStatus,
        statusLabel: requestStatusLabel(targetStatus),
        comment: comment || null,
        link: clientDashboardLink(),
      },
      idempotencyKey: makeIdempotencyKey(
        'request-status-changed',
        `${requestId}:${request.status}:${targetStatus}:${now.getTime()}`,
      ),
    });

    return { ok: true, request: result, previousStatus: request.status };
  });
}

/**
 * Ручное назначение/переназначение заявки администратором.
 * Допускается назначение на недоступного (isAvailable = false), но не
 * заблокированного консультанта.
 */
export async function reassignRequest({
  requestId,
  consultantId,
  actorId,
  comment = '',
  ipAddress = null,
}) {
  const [request, consultant] = await Promise.all([
    prisma.request.findUnique({
      where: { id: requestId },
      include: {
        client: true,
        consultant: true,
        service: { select: { title: true } },
      },
    }),
    prisma.user.findUnique({ where: { id: consultantId } }),
  ]);

  if (!request) {
    return { ok: false, code: 'not_found' };
  }
  if (!consultant || consultant.role !== 'CONSULTANT') {
    return { ok: false, code: 'invalid_consultant' };
  }
  if (consultant.status !== 'ACTIVE') {
    return { ok: false, code: 'consultant_inactive' };
  }
  if (isTerminalRequestStatus(request.status)) {
    return { ok: false, code: 'terminal' };
  }
  if (request.consultantId === consultant.id) {
    return { ok: false, code: 'same_consultant' };
  }

  const previousStatus = request.status;
  const nextStatus = request.status === 'NEW' ? 'ASSIGNED' : request.status;
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const updated = await tx.request.updateMany({
      where: {
        id: requestId,
        status: previousStatus,
        consultantId: request.consultantId,
      },
      data: {
        consultantId: consultant.id,
        status: nextStatus,
        ...(previousStatus === 'NEW' ? { assignedAt: now } : {}),
      },
    });

    if (updated.count !== 1) {
      return { ok: false, code: 'stale' };
    }

    const history = await tx.assignmentHistory.create({
      data: {
        requestId,
        fromConsultantId: request.consultantId,
        toConsultantId: consultant.id,
        changedById: actorId,
        note: comment || null,
      },
    });

    const result = await tx.request.findUnique({ where: { id: requestId } });

    await recordAudit(
      {
        actorId,
        action: request.consultantId ? 'request.reassigned' : 'request.assigned_by_admin',
        entityType: 'Request',
        entityId: requestId,
        metadata: {
          number: request.number,
          fromConsultantId: request.consultantId,
          toConsultantId: consultant.id,
          previousStatus,
          status: nextStatus,
          assignmentId: history.id,
          comment: comment || null,
        },
        ipAddress,
      },
      tx,
    );

    await enqueueNotification(tx, {
      event: 'REQUEST_ASSIGNED',
      recipient: consultant,
      payload: {
        requestNumber: request.number,
        clientName: `${request.lastName} ${request.firstName}`.trim(),
        serviceTitle: request.service?.title ?? null,
        description: request.description,
        link: `${config.appUrl.replace(/\/$/, '')}/consultant/requests/${requestId}`,
      },
      idempotencyKey: makeIdempotencyKey(
        'request-assigned',
        `${requestId}:${consultant.id}:${history.id}`,
      ),
    });

    return { ok: true, request: result, consultant, previousStatus };
  });
}

export default {
  takeRequestFromQueue,
  changeRequestStatus,
  reassignRequest,
};
