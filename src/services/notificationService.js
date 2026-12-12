import prisma from '../config/database.js';
import config from '../config/env.js';
import { normalizeEmail } from '../utils/normalize.js';
import { buildTokenLink } from './tokenLinkService.js';
import {
  getNotificationEvent,
  notificationSubject,
} from './notificationMatrix.js';

const MAX_KEY_LENGTH = 160;

export function makeIdempotencyKey(event, suffix) {
  if (!event || !suffix) {
    throw new Error('Для письма нужны событие и ключ идемпотентности.');
  }
  return `${event}:${suffix}`.slice(0, MAX_KEY_LENGTH);
}

/**
 * Кладёт письмо в email_outbox. Должен вызываться с транзакционным клиентом
 * внутри бизнес-операции, чтобы письмо и изменения данных фиксировались вместе.
 *
 * Повторный вызов с тем же idempotencyKey не создаёт вторую запись.
 */
export async function enqueueEmail(
  client,
  {
    event,
    toEmail,
    payload = {},
    idempotencyKey,
    template,
    subject,
  },
) {
  const eventDefinition = getNotificationEvent(event);
  if (!eventDefinition) {
    throw new Error(`Неизвестное событие уведомления: ${event}`);
  }

  const email = normalizeEmail(toEmail);
  if (!email) {
    throw new Error(`Некорректный email получателя для события ${event}.`);
  }
  if (!idempotencyKey) {
    throw new Error(`Не задан ключ идемпотентности для события ${event}.`);
  }

  const data = {
    toEmail: email,
    subject: subject || notificationSubject(event, payload),
    template: template || eventDefinition.template,
    payload: {
      ...payload,
      timezone: payload.timezone || config.defaultTimezone,
    },
    idempotencyKey,
  };

  await client.emailOutbox.createMany({
    data: [data],
    skipDuplicates: true,
  });

  return data;
}

/**
 * Универсальная точка постановки уведомления по матрице §2.11.
 * recipient — объект пользователя (или минимально { email, role, timezone }).
 */
export async function enqueueNotification(
  client,
  {
    event,
    recipient,
    payload = {},
    idempotencyKey,
    template,
    subject,
  },
) {
  const eventDefinition = getNotificationEvent(event);
  if (!eventDefinition) {
    throw new Error(`Неизвестное событие уведомления: ${event}`);
  }

  if (recipient.role && !eventDefinition.recipients.includes(recipient.role)) {
    throw new Error(
      `Событие ${event} не предназначено для роли ${recipient.role}.`,
    );
  }

  return enqueueEmail(client, {
    event,
    toEmail: recipient.email,
    payload: {
      firstName: recipient.firstName || null,
      timezone: recipient.timezone || config.defaultTimezone,
      ...payload,
    },
    idempotencyKey,
    template,
    subject,
  });
}

/**
 * Письмо активации клиента или приглашения консультанта.
 * Ссылка строится из «сырого» токена, в БД остаётся только его хеш.
 */
export async function enqueueAccountSetupEmail(
  client,
  { user, rawToken, tokenHash, requestNumber = null, requestDetails = null },
) {
  const event = user.role === 'CONSULTANT' ? 'CONSULTANT_INVITE' : 'ACTIVATION_RESEND';
  const link = buildTokenLink(rawToken, event === 'CONSULTANT_INVITE' ? 'CONSULTANT_INVITE' : 'ACTIVATION');

  return enqueueNotification(client, {
    event,
    recipient: user,
    payload: {
      link,
      requestNumber,
      ...requestDetails,
    },
    idempotencyKey: makeIdempotencyKey(event.toLowerCase(), `${user.id}:${tokenHash}`),
  });
}

export async function enqueuePasswordResetEmail(
  client,
  { user, rawToken, tokenHash },
) {
  const link = buildTokenLink(rawToken, 'PASSWORD_RESET');
  return enqueueNotification(client, {
    event: 'PASSWORD_RESET',
    recipient: user,
    payload: { link },
    idempotencyKey: makeIdempotencyKey('password-reset', `${user.id}:${tokenHash}`),
  });
}

/**
 * Постановка уведомления в отдельной транзакции. Используется фоновыми
 * задачами (напоминания, отзывы), где нет внешней бизнес-транзакции.
 */
export async function enqueueNotificationStandalone(options) {
  return prisma.$transaction((tx) => enqueueNotification(tx, options));
}

export default {
  enqueueEmail,
  enqueueNotification,
  enqueueAccountSetupEmail,
  enqueuePasswordResetEmail,
  enqueueNotificationStandalone,
  makeIdempotencyKey,
};
