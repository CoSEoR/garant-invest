import prisma from '../config/database.js';
import { logger } from '../config/logger.js';
import { renderEmail } from './emailTemplates.js';
import { sendEmail as defaultSendEmail } from './emailTransport.js';

export const EMAIL_QUEUE_DEFAULTS = Object.freeze({
  batchSize: 20,
  maxAttempts: 5,
  retryBaseMs: 60 * 1000,
  retryMaxMs: 60 * 60 * 1000,
  staleLockMinutes: 10,
});

function retryDelayMs(attempts, baseMs, maxMs) {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(baseMs * 2 ** exponent, maxMs);
}

function truncateError(error) {
  const message = error?.message ? String(error.message) : String(error);
  return message.slice(0, 2000);
}

/**
 * Атомарно забирает пачку назревших писем. FOR UPDATE SKIP LOCKED не даёт
 * двум запускам планировщика (или двум экземплярам) взять одну и ту же запись.
 * Зависшие SENDING-записи (например, после падения процесса) возвращаются в
 * работу по истечении staleLockMinutes.
 */
export async function claimEmails({
  limit = EMAIL_QUEUE_DEFAULTS.batchSize,
  staleLockMinutes = EMAIL_QUEUE_DEFAULTS.staleLockMinutes,
  idempotencyKeyPrefix = null,
} = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 1, 200));
  const safeStale = Math.max(1, Number(staleLockMinutes) || 10);
  const keyPattern = idempotencyKeyPrefix ? `${idempotencyKeyPrefix}%` : '%';

  return prisma.$queryRaw`
    UPDATE "email_outbox" AS e
    SET status = 'SENDING'::"EmailStatus",
        updated_at = NOW()
    WHERE e.id IN (
      SELECT id
      FROM "email_outbox"
      WHERE next_attempt_at <= NOW()
        AND idempotency_key LIKE ${keyPattern}
        AND (
          status = 'PENDING'::"EmailStatus"
          OR (
            status = 'SENDING'::"EmailStatus"
            AND updated_at < NOW() - (${safeStale}::int * INTERVAL '1 minute')
          )
        )
      ORDER BY next_attempt_at ASC, created_at ASC
      LIMIT ${safeLimit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING
      e.id,
      e.to_email AS "toEmail",
      e.subject,
      e.template,
      e.payload,
      e.idempotency_key AS "idempotencyKey",
      e.status,
      e.attempts,
      e.next_attempt_at AS "nextAttemptAt",
      e.last_error AS "lastError",
      e.created_at AS "createdAt"
  `;
}

async function markSent(row) {
  await prisma.emailOutbox.updateMany({
    where: { id: row.id, status: 'SENDING' },
    data: {
      status: 'SENT',
      sentAt: new Date(),
      attempts: { increment: 1 },
      lastError: null,
      nextAttemptAt: new Date(),
    },
  });
}

async function markFailed(row, error, options) {
  const attempts = row.attempts + 1;
  const exhausted = attempts >= options.maxAttempts;
  const delay = retryDelayMs(attempts, options.retryBaseMs, options.retryMaxMs);

  await prisma.emailOutbox.updateMany({
    where: { id: row.id, status: 'SENDING' },
    data: {
      status: exhausted ? 'FAILED' : 'PENDING',
      attempts,
      lastError: truncateError(error),
      nextAttemptAt: new Date(Date.now() + delay),
    },
  });

  return { exhausted, attempts, delay };
}

/**
 * Обрабатывает пачку писем. SMTP-отправка вынесена за пределы транзакции
 * захвата, поэтому долгий SMTP не блокирует бизнес-операции и другие письма.
 */
export async function processEmailQueue({
  limit = EMAIL_QUEUE_DEFAULTS.batchSize,
  sendMail = defaultSendEmail,
  render = renderEmail,
  maxAttempts = EMAIL_QUEUE_DEFAULTS.maxAttempts,
  retryBaseMs = EMAIL_QUEUE_DEFAULTS.retryBaseMs,
  retryMaxMs = EMAIL_QUEUE_DEFAULTS.retryMaxMs,
  staleLockMinutes = EMAIL_QUEUE_DEFAULTS.staleLockMinutes,
  idempotencyKeyPrefix = null,
} = {}) {
  const options = { maxAttempts, retryBaseMs, retryMaxMs };
  const rows = await claimEmails({ limit, staleLockMinutes, idempotencyKeyPrefix });

  const result = {
    claimed: rows.length,
    sent: 0,
    retried: 0,
    failed: 0,
  };

  for (const row of rows) {
    try {
      const { html, text } = await render(row.template, row.payload || {});
      await sendMail({
        to: row.toEmail,
        subject: row.subject,
        html,
        text,
      });
      await markSent(row);
      result.sent += 1;
      logger.info(
        { emailId: row.id, to: row.toEmail, event: row.idempotencyKey },
        'Письмо отправлено',
      );
    } catch (error) {
      const failure = await markFailed(row, error, options);
      if (failure.exhausted) {
        result.failed += 1;
        logger.error(
          {
            err: error,
            emailId: row.id,
            to: row.toEmail,
            attempts: failure.attempts,
            event: row.idempotencyKey,
          },
          'Письмо не отправлено после исчерпания попыток',
        );
      } else {
        result.retried += 1;
        logger.warn(
          {
            err: error,
            emailId: row.id,
            to: row.toEmail,
            attempts: failure.attempts,
            retryInMs: failure.delay,
            event: row.idempotencyKey,
          },
          'Ошибка отправки письма, запланирован повтор',
        );
      }
    }
  }

  return result;
}

export async function getEmailQueueStats() {
  const groups = await prisma.emailOutbox.groupBy({
    by: ['status'],
    _count: { _all: true },
  });

  return groups.reduce(
    (stats, group) => ({ ...stats, [group.status]: group._count._all }),
    { PENDING: 0, SENDING: 0, SENT: 0, FAILED: 0 },
  );
}

export default { processEmailQueue, claimEmails, getEmailQueueStats, EMAIL_QUEUE_DEFAULTS };
