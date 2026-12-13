import crypto from 'node:crypto';
import prisma from '../src/config/database.js';
import { hashPassword } from '../src/utils/password.js';

let counter = 0;

export function uniqueSuffix() {
  counter += 1;
  return `${Date.now().toString(36)}-${counter}-${crypto.randomBytes(3).toString('hex')}`;
}

export function testEmail(prefix = 'user') {
  return `${prefix}-${uniqueSuffix()}@test.local`;
}

export async function createTestUser({
  role = 'CLIENT',
  status = 'ACTIVE',
  email = testEmail(role.toLowerCase()),
  phone = null,
  password = status === 'ACTIVE' ? 'Password123!' : null,
  firstName = 'Тест',
  lastName = 'Пользователь',
  middleName = null,
  timezone = 'Europe/Moscow',
} = {}) {
  return prisma.user.create({
    data: {
      role,
      status,
      email,
      phone,
      passwordHash: password ? await hashPassword(password) : null,
      firstName,
      lastName,
      middleName,
      timezone,
      activatedAt: status === 'ACTIVE' ? new Date() : null,
    },
  });
}

export async function getCsrfToken(agent, path = '/auth/login') {
  const response = await agent.get(path);
  const match = response.text.match(/name="csrf-token" content="([^"]+)"/);
  if (!match) {
    throw new Error(`CSRF-токен не найден на странице ${path} (статус ${response.status})`);
  }
  return match[1];
}

export async function loginAgent(agent, identifier, password) {
  const csrf = await getCsrfToken(agent, '/auth/login');
  return agent
    .post('/auth/login')
    .type('form')
    .send({ _csrf: csrf, identifier, password, next: '' });
}

export async function cleanupTestData() {
  const users = await prisma.user.findMany({
    where: { email: { endsWith: '@test.local' } },
    select: { id: true, email: true },
  });
  const ids = users.map((user) => user.id);

  const services = await prisma.service.findMany({
    where: { slug: { startsWith: 'test-svc-' } },
    select: { id: true },
  });
  const serviceIds = services.map((service) => service.id);

  if (ids.length > 0) {
    await prisma.emailOutbox.deleteMany({
      where: { toEmail: { endsWith: '@test.local' } },
    });
    await prisma.review.deleteMany({
      where: {
        OR: [{ clientId: { in: ids } }, { consultantId: { in: ids } }],
      },
    });
    await prisma.payment.deleteMany({ where: { clientId: { in: ids } } });
    await prisma.consultantNote.deleteMany({
      where: { OR: [{ authorId: { in: ids } }, { consultation: { clientId: { in: ids } } }] },
    });
    await prisma.consultationReminder.deleteMany({
      where: { consultation: { clientId: { in: ids } } },
    });
    await prisma.consultation.deleteMany({
      where: { OR: [{ clientId: { in: ids } }, { consultantId: { in: ids } }] },
    });
    await prisma.assignmentHistory.deleteMany({
      where: { OR: [{ changedById: { in: ids } }, { request: { clientId: { in: ids } } }] },
    });
    await prisma.consent.deleteMany({ where: { userId: { in: ids } } });
    await prisma.request.deleteMany({
      where: { OR: [{ clientId: { in: ids } }, { consultantId: { in: ids } }] },
    });
    await prisma.token.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] },
    });

    for (const id of ids) {
      await prisma.$executeRaw`
        DELETE FROM "session" WHERE sess->>'userId' = ${id}
      `;
    }

    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }

  if (serviceIds.length > 0) {
    await prisma.service.deleteMany({ where: { id: { in: serviceIds } } });
  }

  await prisma.article.deleteMany({
    where: { slug: { startsWith: 'test-article-' } },
  });
}

export { prisma };
