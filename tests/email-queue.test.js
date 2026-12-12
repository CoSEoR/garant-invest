import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanupTestData,
  createTestUser,
  prisma,
  testEmail,
  uniqueSuffix,
} from './helpers.js';
import { enqueueEmail } from '../src/services/notificationService.js';
import { renderEmail } from '../src/services/emailTemplates.js';
import { processEmailQueue } from '../src/services/emailOutboxService.js';
import { issueActivationForUser } from '../src/services/userService.js';

function queuePrefix() {
  return `test-queue-${uniqueSuffix()}:`;
}

async function cleanupPrefix(prefix) {
  await prisma.emailOutbox.deleteMany({
    where: { idempotencyKey: { startsWith: prefix } },
  });
}

beforeAll(async () => {
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

describe('Email-очередь и шаблоны', () => {
  it('пишет письмо в очередь и откатывает его вместе с транзакцией', async () => {
    return (async () => {
      const prefix = queuePrefix();
      const toEmail = testEmail('outbox-tx');

      await expect(
        prisma.$transaction(async (tx) => {
          await enqueueEmail(tx, {
            event: 'ACTIVATION_RESEND',
            toEmail,
            payload: { firstName: 'Тест', link: 'https://example.test/activate/token' },
            idempotencyKey: `${prefix}rolled-back`,
          });
          throw new Error('business operation failed');
        }),
      ).rejects.toThrow('business operation failed');

      const rolledBack = await prisma.emailOutbox.count({
        where: { idempotencyKey: `${prefix}rolled-back` },
      });
      expect(rolledBack).toBe(0);

      await prisma.$transaction(async (tx) => {
        await enqueueEmail(tx, {
          event: 'ACTIVATION_RESEND',
          toEmail,
          payload: { firstName: 'Тест', link: 'https://example.test/activate/token' },
          idempotencyKey: `${prefix}committed`,
        });
      });

      const committed = await prisma.emailOutbox.findUnique({
        where: { idempotencyKey: `${prefix}committed` },
      });
      expect(committed).not.toBeNull();
      expect(committed.status).toBe('PENDING');
      expect(committed.template).toBe('activation');

      await cleanupPrefix(prefix);
    })();
  });

  it('ставит письмо активации при выдаче ссылки и не дублирует его', async () => {
    const user = await createTestUser({
      status: 'PENDING',
      email: testEmail('activation-queue'),
      firstName: 'Анна',
    });

    const issued = await issueActivationForUser(user.id);
    expect(issued.ok).toBe(true);

    const rows = await prisma.emailOutbox.findMany({
      where: { toEmail: user.email },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].template).toBe('activation');
    expect(rows[0].payload.link).toContain('/auth/activate/');
    expect(rows[0].idempotencyKey.startsWith('activation_resend:')).toBe(true);

    // Повторная выдача ссылки — это новое письмо (новый токен), но старый
    // ключ идемпотентности не даёт отправить одно и то же письмо дважды.
    const duplicate = await enqueueEmail(prisma, {
      event: 'ACTIVATION_RESEND',
      toEmail: user.email,
      payload: rows[0].payload,
      idempotencyKey: rows[0].idempotencyKey,
    });
    expect(duplicate.idempotencyKey).toBe(rows[0].idempotencyKey);

    const afterDuplicate = await prisma.emailOutbox.count({
      where: { toEmail: user.email },
    });
    expect(afterDuplicate).toBe(1);
  });

  it('при недоступном SMTP оставляет письмо в очереди и повторяет позже', async () => {
    const prefix = queuePrefix();
    const toEmail = testEmail('smtp-down');
    const key = `${prefix}retry`;

    await enqueueEmail(prisma, {
      event: 'ACTIVATION_RESEND',
      toEmail,
      payload: { firstName: 'Тест', link: 'https://example.test/activate/token' },
      idempotencyKey: key,
    });

    const failedRun = await processEmailQueue({
      idempotencyKeyPrefix: prefix,
      retryBaseMs: 60_000,
      sendMail: async () => {
        throw new Error('connect ECONNREFUSED smtp.yandex.ru:465');
      },
    });
    expect(failedRun.claimed).toBe(1);
    expect(failedRun.retried).toBe(1);
    expect(failedRun.sent).toBe(0);

    const pending = await prisma.emailOutbox.findUnique({ where: { idempotencyKey: key } });
    expect(pending.status).toBe('PENDING');
    expect(pending.attempts).toBe(1);
    expect(pending.lastError).toContain('ECONNREFUSED');
    expect(pending.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Пока не наступило время повтора, письмо не забирается — дублей нет.
    const earlyRun = await processEmailQueue({ idempotencyKeyPrefix: prefix });
    expect(earlyRun.claimed).toBe(0);

    // Имитируем наступление времени повтора и успешную отправку.
    await prisma.emailOutbox.update({
      where: { idempotencyKey: key },
      data: { nextAttemptAt: new Date(Date.now() - 1000), status: 'PENDING' },
    });

    const sentMessages = [];
    const successRun = await processEmailQueue({
      idempotencyKeyPrefix: prefix,
      sendMail: async (message) => {
        sentMessages.push(message);
      },
    });
    expect(successRun.sent).toBe(1);

    const sent = await prisma.emailOutbox.findUnique({ where: { idempotencyKey: key } });
    expect(sent.status).toBe('SENT');
    expect(sent.attempts).toBe(2);
    expect(sent.sentAt).toBeInstanceOf(Date);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].to).toBe(toEmail);
    expect(sentMessages[0].subject).toContain('Активация');

    // Повторный запуск планировщика не отправляет письмо ещё раз.
    const repeatRun = await processEmailQueue({
      idempotencyKeyPrefix: prefix,
      sendMail: async (message) => {
        sentMessages.push(message);
      },
    });
    expect(repeatRun.claimed).toBe(0);
    expect(sentMessages).toHaveLength(1);

    await cleanupPrefix(prefix);
  });

  it('не отправляет письмо дважды при параллельных запусках планировщика', async () => {
    const prefix = queuePrefix();
    const keys = [];

    for (let index = 0; index < 5; index += 1) {
      const key = `${prefix}parallel-${index}`;
      keys.push(key);
      await enqueueEmail(prisma, {
        event: 'ACTIVATION_RESEND',
        toEmail: testEmail(`parallel-${index}`),
        payload: { firstName: 'Тест', link: `https://example.test/activate/${index}` },
        idempotencyKey: key,
      });
    }

    const sentMessages = [];
    const sendMail = async (message) => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      sentMessages.push(message);
    };

    const [first, second] = await Promise.all([
      processEmailQueue({ idempotencyKeyPrefix: prefix, sendMail }),
      processEmailQueue({ idempotencyKeyPrefix: prefix, sendMail }),
    ]);

    expect(first.claimed + second.claimed).toBe(5);
    expect(sentMessages).toHaveLength(5);
    expect(new Set(sentMessages.map((message) => message.to)).size).toBe(5);

    const statuses = await prisma.emailOutbox.findMany({
      where: { idempotencyKey: { in: keys } },
      select: { status: true },
    });
    expect(statuses.every((row) => row.status === 'SENT')).toBe(true);

    await cleanupPrefix(prefix);
  });

  it('исчерпывает попытки и фиксирует статус FAILED', async () => {
    const prefix = queuePrefix();
    const key = `${prefix}exhausted`;
    const toEmail = testEmail('smtp-failed');

    await prisma.emailOutbox.create({
      data: {
        toEmail,
        subject: 'Тест',
        template: 'activation',
        payload: { firstName: 'Тест', link: 'https://example.test/activate/token' },
        idempotencyKey: key,
        attempts: 4,
        nextAttemptAt: new Date(Date.now() - 1000),
      },
    });

    let attempts = 0;
    const result = await processEmailQueue({
      idempotencyKeyPrefix: prefix,
      maxAttempts: 5,
      sendMail: async () => {
        attempts += 1;
        throw new Error('SMTP timeout');
      },
    });

    expect(result.failed).toBe(1);
    expect(attempts).toBe(1);

    const failed = await prisma.emailOutbox.findUnique({ where: { idempotencyKey: key } });
    expect(failed.status).toBe('FAILED');
    expect(failed.attempts).toBe(5);
    expect(failed.lastError).toContain('SMTP timeout');

    const repeat = await processEmailQueue({ idempotencyKeyPrefix: prefix });
    expect(repeat.claimed).toBe(0);

    await cleanupPrefix(prefix);
  });

  it('рендерит все шаблоны матрицы уведомлений', async () => {
    const { NOTIFICATION_EVENTS } = await import('../src/services/notificationMatrix.js');

    for (const [eventKey, event] of Object.entries(NOTIFICATION_EVENTS)) {
      const { html, text } = await renderEmail(event.template, {
        firstName: 'Тест',
        timezone: 'Europe/Moscow',
      });
      expect(html, eventKey).toContain('Garant Invest');
      expect(html.length, eventKey).toBeGreaterThan(500);
      expect(text.length, eventKey).toBeGreaterThan(10);
    }
  });

  it('учитывает часовой пояс получателя в HTML-письме', async () => {
    const { html, text } = await renderEmail('consultation-created', {
      firstName: 'Иван',
      timezone: 'Asia/Yekaterinburg',
      startAt: '2026-12-20T07:30:00.000Z',
      endAt: '2026-12-20T08:30:00.000Z',
      consultantName: 'Пётр Экспертов',
      serviceTitle: 'Стратегическое консультирование',
      formatLabel: 'Онлайн',
      placeName: 'Яндекс Телемост',
      locationDetails: 'https://telemost.example/room',
      price: '5000.00',
    });

    // 07:30 UTC = 12:30 в Екатеринбурге (UTC+5).
    expect(html).toContain('12:30');
    expect(html).toContain('20 декабря 2026');
    expect(html).toContain('UTC+05:00');
    expect(html).toContain('Яндекс Телемост');
    expect(text).toContain('12:30');
  });
});
