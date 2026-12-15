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

const HOUR = 60 * 60 * 1000;

function uniquePhone() {
  return `+79${crypto.randomInt(100_000_000, 999_999_999)}`;
}

let place;
let service;
let consultant;
let client;
let otherClient;
let assignedRequest;
let clientAgent;
let csrf;
const createdConsultationIds = [];

async function createConsultation({
  startOffsetHours,
  status = 'SCHEDULED',
  paymentStatus = 'NOT_REQUIRED',
  price = '0.00',
  ownerId = client.id,
  withPayment = false,
  type = 'FOLLOW_UP',
} = {}) {
  const startAt = new Date(Date.now() + startOffsetHours * HOUR);
  const consultation = await prisma.consultation.create({
    data: {
      requestId: assignedRequest.id,
      clientId: ownerId,
      consultantId: consultant.id,
      createdById: consultant.id,
      serviceId: service.id,
      placeId: place.id,
      type,
      status,
      paymentStatus,
      price,
      serviceTitle: service.title,
      format: 'ONLINE',
      placeName: place.name,
      locationDetails: 'https://meet.example.test/client-room',
      durationMinutes: 60,
      startAt,
      endAt: new Date(startAt.getTime() + HOUR),
    },
  });
  createdConsultationIds.push(consultation.id);

  if (withPayment) {
    await prisma.payment.create({
      data: {
        consultationId: consultation.id,
        clientId: ownerId,
        amount: price,
        status: paymentStatus,
        mode: 'MOCK',
        paidAt: paymentStatus === 'PAID' ? new Date() : null,
      },
    });
  }

  return consultation;
}

async function countOutbox(key) {
  return prisma.emailOutbox.count({ where: { idempotencyKey: key } });
}

beforeAll(async () => {
  await cleanupTestData();

  const suffix = uniqueSuffix();
  place = await prisma.place.create({
    data: { name: `Место кабинета ${suffix}`, format: 'ONLINE', sortOrder: 999 },
  });
  service = await prisma.service.create({
    data: {
      slug: `test-svc-client-cabinet-${suffix}`,
      title: `Услуга кабинета ${suffix}`,
      description: 'Услуга для проверки личного кабинета.',
      price: '1500.00',
    },
  });

  consultant = await createTestUser({
    role: 'CONSULTANT',
    email: testEmail('client-cabinet-consultant'),
    password: 'Password123!',
    phone: uniquePhone(),
    firstName: 'Елена',
    lastName: 'Экспертова',
    timezone: 'Europe/Moscow',
  });

  client = await createTestUser({
    role: 'CLIENT',
    email: testEmail('client-cabinet'),
    password: 'Password123!',
    phone: uniquePhone(),
    firstName: 'Иван',
    lastName: 'Клиентов',
    middleName: 'Петрович',
    timezone: 'Europe/Moscow',
  });

  otherClient = await createTestUser({
    role: 'CLIENT',
    email: testEmail('client-cabinet-other'),
    password: 'Password123!',
    phone: uniquePhone(),
    firstName: 'Другой',
    lastName: 'Клиент',
    timezone: 'Europe/Moscow',
  });

  assignedRequest = await prisma.request.create({
    data: {
      clientId: client.id,
      consultantId: consultant.id,
      serviceId: service.id,
      status: 'ASSIGNED',
      lastName: 'Клиентов',
      firstName: 'Иван',
      middleName: 'Петрович',
      email: client.email,
      phone: client.phone,
      description: 'Вопрос по личному кабинету.',
      idempotencyKey: `test-client-cabinet-${suffix}`,
      assignedAt: new Date(),
    },
  });

  clientAgent = request.agent(app);
  await loginAgent(clientAgent, client.email, 'Password123!');
  csrf = await getCsrfToken(clientAgent, '/client');
});

afterAll(async () => {
  if (createdConsultationIds.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { entityType: 'Consultation', entityId: { in: createdConsultationIds } },
    });
  }
  await cleanupTestData();
  if (place) {
    await prisma.place.deleteMany({ where: { id: place.id } });
  }
  await prisma.$disconnect();
});

describe('Личный кабинет клиента и отмены (этап 6)', () => {
  it('показывает профиль, заявки, консультации и оплаты', async () => {
    const consultation = await createConsultation({
      startOffsetHours: 72,
      paymentStatus: 'PAID',
      price: '1500.00',
      withPayment: true,
    });

    const dashboard = await clientAgent.get('/client').expect(200);
    expect(dashboard.text).toContain('Мои данные');
    expect(dashboard.text).toContain(client.email);
    expect(dashboard.text).toContain('Оплаты');
    expect(dashboard.text).toContain('Оплачена');

    const requests = await clientAgent.get('/client/requests').expect(200);
    expect(requests.text).toContain(`№${assignedRequest.number}`);

    const list = await clientAgent.get('/client/consultations?view=upcoming').expect(200);
    expect(list.text).toContain(service.title);
    expect(list.text).toContain(place.name);

    const detail = await clientAgent
      .get(`/client/consultations/${consultation.id}`)
      .expect(200);
    expect(detail.text).toContain(service.title);
    expect(detail.text).toContain(consultant.lastName);
    expect(detail.text).toContain(place.name);
    expect(detail.text).toContain('https://meet.example.test/client-room');
    expect(detail.text).toContain('60 минут');
    expect(detail.text).toContain('1500.00');
    expect(detail.text).toContain('Онлайн');
    expect(detail.text).toContain('Оплачена');
    expect(detail.text).toContain('Отмена консультации');
    expect(detail.text).toContain('более 24 часов');
  });

  it('отменяет оплаченную консультацию более чем за 24 часа с возвратом', async () => {
    const consultation = await createConsultation({
      startOffsetHours: 48,
      paymentStatus: 'PAID',
      price: '2000.00',
      withPayment: true,
    });

    const response = await clientAgent
      .post(`/client/consultations/${consultation.id}/cancel`)
      .type('form')
      .send({ _csrf: csrf, reason: 'Изменились планы.' });

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(`/client/consultations/${consultation.id}`);

    const updated = await prisma.consultation.findUnique({
      where: { id: consultation.id },
      include: { payment: true },
    });
    expect(updated.status).toBe('CANCELLED_BY_CLIENT');
    expect(updated.cancelledById).toBe(client.id);
    expect(updated.cancelledAt).toBeInstanceOf(Date);
    expect(updated.cancellationReason).toBe('Изменились планы.');
    expect(updated.paymentStatus).toBe('REFUNDED');
    expect(updated.payment.status).toBe('REFUNDED');
    expect(updated.payment.refundedAt).toBeInstanceOf(Date);

    expect(
      await countOutbox(`consultation-cancelled:${consultation.id}:consultant`),
    ).toBe(1);
    expect(await countOutbox(`payment-refunded:${consultation.id}`)).toBe(1);

    const audit = await prisma.auditLog.findFirst({
      where: {
        entityType: 'Consultation',
        entityId: consultation.id,
        action: 'payment.refunded',
      },
    });
    expect(audit).not.toBeNull();

    const detail = await clientAgent
      .get(`/client/consultations/${consultation.id}`)
      .expect(200);
    expect(detail.text).toContain('Консультация отменена');
    expect(detail.text).toContain('Изменились планы.');
    expect(detail.text).toContain('возвращена');
  });

  it('отменяет консультацию за 24 часа и менее без возврата оплаты', async () => {
    const consultation = await createConsultation({
      startOffsetHours: 2,
      paymentStatus: 'PAID',
      price: '2000.00',
      withPayment: true,
    });

    const response = await clientAgent
      .post(`/client/consultations/${consultation.id}/cancel`)
      .type('form')
      .send({ _csrf: csrf, reason: '' });

    expect(response.status).toBe(302);

    const updated = await prisma.consultation.findUnique({
      where: { id: consultation.id },
      include: { payment: true },
    });
    expect(updated.status).toBe('CANCELLED_BY_CLIENT');
    expect(updated.cancelledById).toBe(client.id);
    expect(updated.cancellationReason).toBeNull();
    expect(updated.paymentStatus).toBe('PAID');
    expect(updated.payment.status).toBe('PAID');
    expect(updated.payment.refundedAt).toBeNull();
    expect(await countOutbox(`payment-refunded:${consultation.id}`)).toBe(0);
    expect(
      await countOutbox(`consultation-cancelled:${consultation.id}:consultant`),
    ).toBe(1);
  });

  it('не отменяет начавшуюся, завершённую и чужую консультацию', async () => {
    const started = await createConsultation({
      startOffsetHours: -1,
      paymentStatus: 'PAID',
      price: '2000.00',
      withPayment: true,
    });
    const startedResponse = await clientAgent
      .post(`/client/consultations/${started.id}/cancel`)
      .type('form')
      .send({ _csrf: csrf });
    expect(startedResponse.status).toBe(302);
    const startedAfter = await prisma.consultation.findUnique({ where: { id: started.id } });
    expect(startedAfter.status).toBe('SCHEDULED');
    expect(startedAfter.paymentStatus).toBe('PAID');

    const completed = await createConsultation({
      startOffsetHours: -3,
      status: 'COMPLETED',
      paymentStatus: 'PAID',
      price: '1000.00',
      withPayment: true,
    });
    const completedResponse = await clientAgent
      .post(`/client/consultations/${completed.id}/cancel`)
      .type('form')
      .send({ _csrf: csrf });
    expect(completedResponse.status).toBe(302);
    const completedAfter = await prisma.consultation.findUnique({ where: { id: completed.id } });
    expect(completedAfter.status).toBe('COMPLETED');

    const foreign = await createConsultation({
      startOffsetHours: 96,
      ownerId: otherClient.id,
      paymentStatus: 'PAID',
      price: '1000.00',
      withPayment: true,
    });
    const foreignResponse = await clientAgent
      .post(`/client/consultations/${foreign.id}/cancel`)
      .type('form')
      .send({ _csrf: csrf, reason: 'Чужая консультация' });
    expect(foreignResponse.status).toBe(404);

    const foreignAfter = await prisma.consultation.findUnique({ where: { id: foreign.id } });
    expect(foreignAfter.status).toBe('SCHEDULED');
    expect(foreignAfter.clientId).toBe(otherClient.id);
  });

  it('возвращает оплату при отмене консультации консультантом', async () => {
    const consultation = await createConsultation({
      startOffsetHours: 120,
      paymentStatus: 'PAID',
      price: '3000.00',
      withPayment: true,
    });

    const consultantAgent = request.agent(app);
    await loginAgent(consultantAgent, consultant.email, 'Password123!');
    const consultantCsrf = await getCsrfToken(consultantAgent, '/consultant');
    const response = await consultantAgent
      .post(`/consultant/consultations/${consultation.id}/cancel`)
      .type('form')
      .send({ _csrf: consultantCsrf, reason: 'Заболел.' });

    expect(response.status).toBe(302);

    const updated = await prisma.consultation.findUnique({
      where: { id: consultation.id },
      include: { payment: true },
    });
    expect(updated.status).toBe('CANCELLED_BY_CONSULTANT');
    expect(updated.paymentStatus).toBe('REFUNDED');
    expect(updated.payment.status).toBe('REFUNDED');
    expect(await countOutbox(`payment-refunded:${consultation.id}`)).toBe(1);
  });

  it('не меняет email при редактировании профиля и проверяет уникальность телефона', async () => {
    const original = await prisma.user.findUnique({ where: { id: client.id } });
    const newPhone = uniquePhone();

    const profileCsrf = await getCsrfToken(clientAgent, '/account/profile');
    const saved = await clientAgent
      .post('/account/profile')
      .type('form')
      .send({
        _csrf: profileCsrf,
        lastName: 'Клиентов',
        firstName: 'Иван',
        middleName: 'Петрович',
        phone: newPhone,
        timezone: 'Asia/Yekaterinburg',
      });
    expect(saved.status).toBe(302);

    const updated = await prisma.user.findUnique({ where: { id: client.id } });
    expect(updated.email).toBe(original.email);
    expect(updated.phone).toBe(newPhone);
    expect(updated.timezone).toBe('Asia/Yekaterinburg');

    const conflictCsrf = await getCsrfToken(clientAgent, '/account/profile');
    const conflict = await clientAgent
      .post('/account/profile')
      .type('form')
      .send({
        _csrf: conflictCsrf,
        lastName: 'Клиентов',
        firstName: 'Иван',
        middleName: 'Петрович',
        phone: consultant.phone,
        timezone: 'Asia/Yekaterinburg',
      });
    expect(conflict.status).toBe(422);
    expect(conflict.text).toContain('уже привязан к другому аккаунту');

    const afterConflict = await prisma.user.findUnique({ where: { id: client.id } });
    expect(afterConflict.phone).toBe(newPhone);
    expect(afterConflict.email).toBe(original.email);
  });
});
