import prisma from '../config/database.js';
import config from '../config/env.js';
import { normalizeEmail, normalizePhone } from '../utils/normalize.js';
import { sanitizeTimezone } from '../utils/timezone.js';
import { issueToken } from './tokenService.js';
import { buildTokenLink } from './tokenLinkService.js';
import { getDocumentVersion } from './settingsService.js';
import {
  enqueueNotification,
  makeIdempotencyKey,
} from './notificationService.js';
import { recordAudit } from './auditService.js';

function uniqueTarget(error) {
  const target = error?.meta?.target;
  if (Array.isArray(target)) {
    return target.join(',');
  }
  return typeof target === 'string' ? target : '';
}

async function pickAvailableConsultant(tx) {
  const consultants = await tx.user.findMany({
    where: {
      role: 'CONSULTANT',
      status: 'ACTIVE',
      isAvailable: true,
    },
    select: { id: true, firstName: true, lastName: true, email: true, timezone: true },
  });

  if (consultants.length === 0) {
    return null;
  }

  return consultants[Math.floor(Math.random() * consultants.length)];
}

/**
 * Создаёт публичную заявку со снимком контактов, согласием, назначением
 * консультанта и постановкой писем в очередь — всё в одной транзакции.
 */
export async function createPublicRequest(input, { ipAddress = null, userAgent = null } = {}) {
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);

  if (!email) {
    return { ok: false, code: 'invalid_email' };
  }
  if (!phone) {
    return { ok: false, code: 'invalid_phone' };
  }

  const existingRequest = await prisma.request.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existingRequest) {
    return { ok: true, duplicate: true, request: existingRequest };
  }

  const existingUser = await prisma.user.findUnique({ where: { email } });

  if (existingUser && ['CONSULTANT', 'ADMIN'].includes(existingUser.role)) {
    return { ok: false, code: 'staff_email' };
  }
  if (existingUser && existingUser.status === 'BLOCKED') {
    return { ok: false, code: 'blocked' };
  }

  const phoneOwner = await prisma.user.findUnique({ where: { phone } });
  if (phoneOwner && phoneOwner.id !== existingUser?.id) {
    return { ok: false, code: 'phone_taken' };
  }

  let service = null;
  if (input.serviceId) {
    service = await prisma.service.findFirst({
      where: { id: input.serviceId, isArchived: false },
    });
    if (!service) {
      return { ok: false, code: 'invalid_service' };
    }
  }

  const timezone = sanitizeTimezone(input.timezone);
  const documentVersion = await getDocumentVersion('PRIVACY_POLICY');

  try {
    const result = await prisma.$transaction(async (tx) => {
      let clientUser = existingUser;

      if (!clientUser) {
        clientUser = await tx.user.create({
          data: {
            role: 'CLIENT',
            status: 'PENDING',
            email,
            phone,
            lastName: input.lastName,
            firstName: input.firstName,
            middleName: input.middleName || null,
            timezone,
          },
        });
      }

      const request = await tx.request.create({
        data: {
          clientId: clientUser.id,
          serviceId: service?.id ?? null,
          status: 'NEW',
          lastName: input.lastName,
          firstName: input.firstName,
          middleName: input.middleName || null,
          email,
          phone,
          description: input.description?.trim() || '',
          idempotencyKey: input.idempotencyKey,
        },
      });

      await tx.consent.create({
        data: {
          userId: clientUser.id,
          requestId: request.id,
          documentType: 'PRIVACY_POLICY',
          documentVersion,
          ipAddress,
          userAgent,
        },
      });

      const consultant = await pickAvailableConsultant(tx);
      let assignedRequest = request;

      if (consultant) {
        assignedRequest = await tx.request.update({
          where: { id: request.id },
          data: {
            consultantId: consultant.id,
            status: 'ASSIGNED',
            assignedAt: new Date(),
          },
        });

        await tx.assignmentHistory.create({
          data: {
            requestId: request.id,
            fromConsultantId: null,
            toConsultantId: consultant.id,
            changedById: null,
            note: 'Автоматическое распределение при создании заявки',
          },
        });
      }

      await recordAudit(
        {
          actorId: clientUser.id,
          action: 'request.created',
          entityType: 'Request',
          entityId: request.id,
          metadata: {
            number: request.number,
            serviceId: service?.id ?? null,
            assignedConsultantId: consultant?.id ?? null,
            idempotencyKey: input.idempotencyKey,
          },
          ipAddress,
        },
        tx,
      );

      if (consultant) {
        await recordAudit(
          {
            actorId: null,
            action: 'request.auto_assigned',
            entityType: 'Request',
            entityId: request.id,
            metadata: { consultantId: consultant.id },
            ipAddress,
          },
          tx,
        );
      }

      // Новому клиенту и неактивированному аккаунту нужна ссылка активации.
      let activationLink = null;
      if (clientUser.role === 'CLIENT' && clientUser.status === 'PENDING') {
        const token = await issueToken(
          { userId: clientUser.id, type: 'ACTIVATION', expiresInMs: null },
          tx,
        );
        activationLink = buildTokenLink(token.rawToken, 'ACTIVATION');
      }

      await enqueueNotification(tx, {
        event: 'REQUEST_CREATED',
        recipient: clientUser,
        payload: {
          firstName: input.firstName,
          requestNumber: request.number,
          serviceTitle: service?.title ?? null,
          description: request.description,
          link: activationLink,
          timezone: clientUser.timezone || timezone,
        },
        idempotencyKey: makeIdempotencyKey('request-created', request.id),
      });

      if (consultant) {
        await enqueueNotification(tx, {
          event: 'REQUEST_ASSIGNED',
          recipient: consultant,
          payload: {
            firstName: consultant.firstName,
            requestNumber: request.number,
            clientName: `${input.lastName} ${input.firstName}`.trim(),
            serviceTitle: service?.title ?? null,
            description: request.description,
            link: `${config.appUrl.replace(/\/$/, '')}/consultant`,
          },
          idempotencyKey: makeIdempotencyKey('request-assigned', `${request.id}:${consultant.id}`),
        });
      }

      return {
        request: assignedRequest,
        clientUser,
        consultant,
        activationLink,
      };
    });

    return { ok: true, ...result, duplicate: false };
  } catch (error) {
    if (error?.code === 'P2002') {
      const target = uniqueTarget(error);

      if (target.includes('idempotency_key')) {
        const existingRequest = await prisma.request.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existingRequest) {
          return { ok: true, duplicate: true, request: existingRequest };
        }
      }

      if (target.includes('phone')) {
        return { ok: false, code: 'phone_taken' };
      }
      if (target.includes('email')) {
        const user = await prisma.user.findUnique({ where: { email } });
        if (user && ['CONSULTANT', 'ADMIN'].includes(user.role)) {
          return { ok: false, code: 'staff_email' };
        }
        return { ok: false, code: 'email_taken' };
      }

      // Некоторые версии Prisma не сообщают имя ограничения. Определяем
      // конфликт по фактическому состоянию таблиц.
      const existingRequest = await prisma.request.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existingRequest) {
        return { ok: true, duplicate: true, request: existingRequest };
      }

      const emailUser = await prisma.user.findUnique({ where: { email } });
      if (emailUser && ['CONSULTANT', 'ADMIN'].includes(emailUser.role)) {
        return { ok: false, code: 'staff_email' };
      }

      const phoneOwnerAfterRace = await prisma.user.findUnique({ where: { phone } });
      if (phoneOwnerAfterRace && phoneOwnerAfterRace.id !== emailUser?.id) {
        return { ok: false, code: 'phone_taken' };
      }

      return { ok: false, code: 'email_taken' };
    }

    throw error;
  }
}

export default { createPublicRequest };
