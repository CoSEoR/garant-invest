import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import {
  cleanupTestData,
  createTestUser,
  getCsrfToken,
  loginAgent,
  prisma,
  testEmail,
  uniqueSuffix,
} from './helpers.js';

function uniquePhone() {
  const digits = crypto.randomInt(100_000_000, 999_999_999);
  return `+79${digits}`;
}

async function idempotencyKeyFromRequestPage(agent) {
  const page = await agent.get('/request').expect(200);
  const idempotencyKey = page.text.match(/name="idempotencyKey" value="([^"]+)"/)?.[1];
  const csrf = page.text.match(/name="csrf-token" content="([^"]+)"/)?.[1];
  expect(idempotencyKey).toBeTruthy();
  expect(csrf).toBeTruthy();
  return { idempotencyKey, csrf };
}

beforeAll(async () => {
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

describe('Заявки и распределение (этап 4)', () => {
  it('ставит заявку в очередь без доступных консультантов и атомарно назначает при взятии', async () => {
    // Гарантируем отсутствие доступных консультантов на время сценария.
    const availableConsultants = await prisma.user.findMany({
      where: { role: 'CONSULTANT', status: 'ACTIVE', isAvailable: true },
      select: { id: true },
    });

    if (availableConsultants.length > 0) {
      await prisma.user.updateMany({
        where: { id: { in: availableConsultants.map((item) => item.id) } },
        data: { isAvailable: false },
      });
    }

    try {
      const suffix = uniqueSuffix();
      const consultantOne = await createTestUser({
        role: 'CONSULTANT',
        email: testEmail('queue-consultant-1'),
        password: 'Password123!',
        phone: uniquePhone(),
        firstName: 'Иван',
        lastName: 'Первый',
      });
      const consultantTwo = await createTestUser({
        role: 'CONSULTANT',
        email: testEmail('queue-consultant-2'),
        password: 'Password123!',
        phone: uniquePhone(),
        firstName: 'Пётр',
        lastName: 'Второй',
      });
      const admin = await createTestUser({
        role: 'ADMIN',
        email: testEmail('queue-admin'),
        password: 'AdminPassword123!',
      });

      const service = await prisma.service.create({
        data: {
          slug: `test-svc-queue-${suffix}`,
          title: `Услуга очереди ${suffix}`,
          description: 'Описание услуги для проверки очереди неназначенных заявок.',
          price: '1000.00',
        },
      });

      const clientAgent = request.agent(app);
      const { idempotencyKey, csrf } = await idempotencyKeyFromRequestPage(clientAgent);
      const email = testEmail('queue-client');
      const phone = uniquePhone();
      const description = `Нужна консультация по распределению ${suffix}`;

      const created = await clientAgent
        .post('/request')
        .type('form')
        .send({
          _csrf: csrf,
          idempotencyKey,
          lastName: 'Клиентов',
          firstName: 'Клиент',
          middleName: 'Тестович',
          email,
          phone,
          serviceId: service.id,
          description,
          consent: 'on',
          timezone: 'Europe/Moscow',
        });

      expect(created.status).toBe(302);
      expect(created.headers.location).toBe('/request/success');

      const requestRow = await prisma.request.findFirst({
        where: { idempotencyKey },
        include: { assignments: true },
      });
      expect(requestRow).not.toBeNull();
      expect(requestRow.status).toBe('NEW');
      expect(requestRow.consultantId).toBeNull();
      expect(requestRow.assignments).toHaveLength(0);

      const agentOne = request.agent(app);
      const loginOne = await loginAgent(agentOne, consultantOne.email, 'Password123!');
      expect(loginOne.status).toBe(302);

      const agentTwo = request.agent(app);
      const loginTwo = await loginAgent(agentTwo, consultantTwo.email, 'Password123!');
      expect(loginTwo.status).toBe(302);

      // Очередь показывает сокращённые данные без контактов клиента.
      const queueOne = await agentOne.get('/consultant/queue').expect(200);
      expect(queueOne.text).toContain(`№${requestRow.number}`);
      expect(queueOne.text).toContain(service.title);
      expect(queueOne.text).toContain(suffix);
      expect(queueOne.text).not.toContain(email);
      expect(queueOne.text).not.toContain(phone);

      const queueTwo = await agentTwo.get('/consultant/queue').expect(200);
      expect(queueTwo.text).toContain(`№${requestRow.number}`);

      const queueCsrf = await getCsrfToken(agentOne, '/consultant/queue');
      const taken = await agentOne
        .post(`/consultant/requests/${requestRow.id}/take`)
        .type('form')
        .send({ _csrf: queueCsrf });

      expect(taken.status).toBe(302);
      expect(taken.headers.location).toBe(`/consultant/requests/${requestRow.id}`);

      const assigned = await prisma.request.findUnique({
        where: { id: requestRow.id },
        include: { assignments: true },
      });
      expect(assigned.status).toBe('ASSIGNED');
      expect(assigned.consultantId).toBe(consultantOne.id);
      expect(assigned.assignments).toHaveLength(1);
      expect(assigned.assignments[0].toConsultantId).toBe(consultantOne.id);
      expect(assigned.assignments[0].changedById).toBe(consultantOne.id);

      const takeAudit = await prisma.auditLog.findFirst({
        where: { entityType: 'Request', entityId: requestRow.id, action: 'request.taken_from_queue' },
      });
      expect(takeAudit).not.toBeNull();

      // Контактные данные открываются только назначенному консультанту.
      const detail = await agentOne.get(`/consultant/requests/${requestRow.id}`).expect(200);
      expect(detail.text).toContain(email);
      expect(detail.text).toContain(phone);
      await agentTwo.get(`/consultant/requests/${requestRow.id}`).expect(404);

      const queueAfterTake = await agentTwo.get('/consultant/queue').expect(200);
      expect(queueAfterTake.text).not.toContain(`№${requestRow.number}`);

      // Повторное взятие другим консультантом не меняет назначение.
      const queueCsrfTwo = await getCsrfToken(agentTwo, '/consultant/queue');
      const secondTake = await agentTwo
        .post(`/consultant/requests/${requestRow.id}/take`)
        .type('form')
        .send({ _csrf: queueCsrfTwo });
      expect(secondTake.status).toBe(302);
      expect(secondTake.headers.location).toBe('/consultant/queue');

      const stillAssigned = await prisma.request.findUnique({
        where: { id: requestRow.id },
        include: { assignments: true },
      });
      expect(stillAssigned.consultantId).toBe(consultantOne.id);
      expect(stillAssigned.assignments).toHaveLength(1);

      // Администратор вручную переназначает заявку с сохранением истории.
      const adminAgent = request.agent(app);
      const adminLogin = await loginAgent(adminAgent, admin.email, 'AdminPassword123!');
      expect(adminLogin.status).toBe(302);

      const adminDetail = await adminAgent.get(`/admin/requests/${requestRow.id}`).expect(200);
      expect(adminDetail.text).toContain(email);
      const adminCsrf = await getCsrfToken(adminAgent, `/admin/requests/${requestRow.id}`);
      const reassigned = await adminAgent
        .post(`/admin/requests/${requestRow.id}/reassign`)
        .type('form')
        .send({ _csrf: adminCsrf, consultantId: consultantTwo.id, comment: 'Передача по нагрузке' });

      expect(reassigned.status).toBe(302);
      expect(reassigned.headers.location).toBe(`/admin/requests/${requestRow.id}`);

      const reassignedRow = await prisma.request.findUnique({
        where: { id: requestRow.id },
        include: { assignments: { orderBy: { createdAt: 'asc' } } },
      });
      expect(reassignedRow.consultantId).toBe(consultantTwo.id);
      expect(reassignedRow.assignments).toHaveLength(2);
      expect(reassignedRow.assignments[1].fromConsultantId).toBe(consultantOne.id);
      expect(reassignedRow.assignments[1].toConsultantId).toBe(consultantTwo.id);
      expect(reassignedRow.assignments[1].changedById).toBe(admin.id);
      expect(reassignedRow.assignments[1].note).toBe('Передача по нагрузке');

      const reassignAudit = await prisma.auditLog.findFirst({
        where: { entityType: 'Request', entityId: requestRow.id, action: 'request.reassigned' },
      });
      expect(reassignAudit).not.toBeNull();

      const assignedEmail = await prisma.emailOutbox.findFirst({
        where: { toEmail: consultantTwo.email, template: 'request-assigned' },
      });
      expect(assignedEmail).not.toBeNull();

      // Прежний консультант теряет доступ, новый — получает.
      await agentOne.get(`/consultant/requests/${requestRow.id}`).expect(404);
      const newDetail = await agentTwo.get(`/consultant/requests/${requestRow.id}`).expect(200);
      expect(newDetail.text).toContain(email);

      // Новый владелец переводит заявку в работу и закрывает.
      const statusCsrf = await getCsrfToken(agentTwo, `/consultant/requests/${requestRow.id}`);
      const inProgress = await agentTwo
        .post(`/consultant/requests/${requestRow.id}/status`)
        .type('form')
        .send({ _csrf: statusCsrf, status: 'IN_PROGRESS' });
      expect(inProgress.status).toBe(302);
      expect((await prisma.request.findUnique({ where: { id: requestRow.id } })).status).toBe(
        'IN_PROGRESS',
      );

      const closed = await agentTwo
        .post(`/consultant/requests/${requestRow.id}/status`)
        .type('form')
        .send({ _csrf: statusCsrf, status: 'CLOSED' });
      expect(closed.status).toBe(302);

      const closedRow = await prisma.request.findUnique({ where: { id: requestRow.id } });
      expect(closedRow.status).toBe('CLOSED');
      expect(closedRow.closedAt).not.toBeNull();

      // Клиент получает письма об изменении статуса (кроме назначения).
      const statusEmails = await prisma.emailOutbox.findMany({
        where: { toEmail: email, template: 'request-status-changed' },
      });
      expect(statusEmails.length).toBe(2);

      // Недопустимый переход из CLOSED не выполняется.
      const invalid = await agentTwo
        .post(`/consultant/requests/${requestRow.id}/status`)
        .type('form')
        .send({ _csrf: statusCsrf, status: 'IN_PROGRESS' });
      expect(invalid.status).toBe(302);
      expect((await prisma.request.findUnique({ where: { id: requestRow.id } })).status).toBe(
        'CLOSED',
      );

      // Закрытую заявку нельзя отменить.
      const cancelCsrf = await getCsrfToken(adminAgent, `/admin/requests/${requestRow.id}`);
      const cancel = await adminAgent
        .post(`/admin/requests/${requestRow.id}/cancel`)
        .type('form')
        .send({ _csrf: cancelCsrf, comment: 'Отмена закрытой заявки' });
      expect(cancel.status).toBe(302);
      expect((await prisma.request.findUnique({ where: { id: requestRow.id } })).status).toBe(
        'CLOSED',
      );

      await prisma.service.delete({ where: { id: service.id } });
    } finally {
      if (availableConsultants.length > 0) {
        await prisma.user.updateMany({
          where: { id: { in: availableConsultants.map((item) => item.id) } },
          data: { isAvailable: true },
        });
      }
    }
  });
});
