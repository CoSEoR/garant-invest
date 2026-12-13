import crypto from 'node:crypto';
import { formatInTimeZone } from 'date-fns-tz';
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

const TIMEZONE = 'Europe/Moscow';

function uniquePhone() {
  return `+79${crypto.randomInt(100_000_000, 999_999_999)}`;
}

function localSlot(daysFromNow, hour = 10) {
  const date = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  return {
    date: formatInTimeZone(date, TIMEZONE, 'yyyy-MM-dd'),
    time: `${String(hour).padStart(2, '0')}:00`,
  };
}

function consultationEmailCount(event, email) {
  return prisma.emailOutbox.count({
    where: { toEmail: email, idempotencyKey: { startsWith: `${event.toLowerCase()}:` } },
  });
}

let place;
let service;
let consultant;
let secondConsultant;
let client;
let assignedRequest;
let consultantAgent;
let csrf;
const createdConsultationIds = [];

beforeAll(async () => {
  await cleanupTestData();

  const suffix = uniqueSuffix();
  place = await prisma.place.create({
    data: { name: `Тестовое место ${suffix}`, format: 'ONLINE', sortOrder: 999 },
  });
  service = await prisma.service.create({
    data: {
      slug: `test-svc-consultation-${suffix}`,
      title: `Услуга консультации ${suffix}`,
      description: 'Услуга для проверки консультаций.',
      price: '2500.00',
    },
  });

  consultant = await createTestUser({
    role: 'CONSULTANT',
    email: testEmail('consultant-primary'),
    password: 'Password123!',
    phone: uniquePhone(),
    firstName: 'Анна',
    lastName: 'Основная',
    timezone: TIMEZONE,
  });
  secondConsultant = await createTestUser({
    role: 'CONSULTANT',
    email: testEmail('consultant-secondary'),
    password: 'Password123!',
    phone: uniquePhone(),
    firstName: 'Борис',
    lastName: 'Второй',
    timezone: TIMEZONE,
  });
  client = await createTestUser({
    role: 'CLIENT',
    email: testEmail('consultation-client'),
    password: 'Password123!',
    phone: uniquePhone(),
    firstName: 'Клиент',
    lastName: 'Тестовый',
    timezone: TIMEZONE,
  });

  assignedRequest = await prisma.request.create({
    data: {
      clientId: client.id,
      consultantId: consultant.id,
      serviceId: service.id,
      status: 'ASSIGNED',
      lastName: 'Тестовый',
      firstName: 'Клиент',
      email: client.email,
      phone: client.phone,
      description: 'Нужна вводная консультация.',
      idempotencyKey: `test-consultation-${suffix}`,
      assignedAt: new Date(),
    },
  });

  consultantAgent = request.agent(app);
  await loginAgent(consultantAgent, consultant.email, 'Password123!');
  csrf = await getCsrfToken(consultantAgent, '/consultant');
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

describe('Консультации (этап 5)', () => {
  it('переключает доступность и пишет аудит', async () => {
    const response = await consultantAgent
      .post('/consultant/availability')
      .type('form')
      .send({ _csrf: csrf, isAvailable: '1' });

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('/consultant');

    const updated = await prisma.user.findUnique({ where: { id: consultant.id } });
    expect(updated.isAvailable).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'consultant.availability_changed', entityId: consultant.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).not.toBeNull();
  });

  it('создаёт бесплатную вводную консультацию и запрещает вторую', async () => {
    const slot = localSlot(2, 10);
    const payload = {
      _csrf: csrf,
      date: slot.date,
      time: slot.time,
      durationMinutes: '60',
      placeId: place.id,
      locationDetails: 'https://meet.example.test/room',
      clientNote: 'Созвонимся по ссылке.',
    };

    const created = await consultantAgent
      .post(`/consultant/requests/${assignedRequest.id}/consultations/introductory`)
      .type('form')
      .send(payload);

    expect(created.status).toBe(302);
    expect(created.headers.location).toMatch(/^\/consultant\/consultations\//);

    const consultation = await prisma.consultation.findFirst({
      where: { requestId: assignedRequest.id, type: 'INTRODUCTORY' },
    });
    expect(consultation).not.toBeNull();
    createdConsultationIds.push(consultation.id);
    expect(consultation.consultantId).toBe(consultant.id);
    expect(consultation.status).toBe('SCHEDULED');
    expect(Number(consultation.price)).toBe(0);
    expect(consultation.paymentStatus).toBe('NOT_REQUIRED');
    expect(consultation.serviceTitle).toBe(service.title);
    expect(consultation.format).toBe('ONLINE');
    expect(consultation.placeName).toBe(place.name);

    const emailCount = await consultationEmailCount('CONSULTATION_CREATED', client.email);
    expect(emailCount).toBeGreaterThanOrEqual(1);

    const repeated = await consultantAgent
      .post(`/consultant/requests/${assignedRequest.id}/consultations/introductory`)
      .type('form')
      .send({ ...payload, time: localSlot(2, 11).time });

    expect(repeated.status).toBe(302);
    const count = await prisma.consultation.count({
      where: { requestId: assignedRequest.id, type: 'INTRODUCTORY' },
    });
    expect(count).toBe(1);

    const clientAgent = request.agent(app);
    await loginAgent(clientAgent, client.email, 'Password123!');
    const page = await clientAgent.get('/client/consultations').expect(200);
    expect(page.text).toContain('Вводная');
    expect(page.text).toContain(place.name);
  });

  it('отклоняет флаг «нужен именно я», если консультант недоступен', async () => {
    await prisma.user.update({ where: { id: consultant.id }, data: { isAvailable: false } });

    const slot = localSlot(3, 10);
    const response = await consultantAgent
      .post(`/consultant/requests/${assignedRequest.id}/consultations/follow-up`)
      .type('form')
      .send({
        _csrf: csrf,
        date: slot.date,
        time: slot.time,
        durationMinutes: '60',
        price: '3000',
        placeId: place.id,
        locationDetails: 'https://meet.example.test/follow-up',
        clientNote: '',
        requiresCurrentConsultant: 'on',
      });

    expect(response.status).toBe(422);
    expect(response.text).toContain('недоступны');

    const count = await prisma.consultation.count({
      where: { requestId: assignedRequest.id, type: 'FOLLOW_UP' },
    });
    expect(count).toBe(0);
  });

  it('создаёт повторную консультацию со снимком стоимости и назначает другого специалиста', async () => {
    await prisma.user.update({ where: { id: consultant.id }, data: { isAvailable: false } });
    await prisma.user.update({ where: { id: secondConsultant.id }, data: { isAvailable: true } });

    const otherAvailable = await prisma.user.findMany({
      where: {
        role: 'CONSULTANT',
        status: 'ACTIVE',
        isAvailable: true,
        id: { notIn: [consultant.id, secondConsultant.id] },
      },
      select: { id: true },
    });
    const otherIds = otherAvailable.map((item) => item.id);
    if (otherIds.length > 0) {
      await prisma.user.updateMany({
        where: { id: { in: otherIds } },
        data: { isAvailable: false },
      });
    }

    try {
      const slot = localSlot(3, 10);
      const response = await consultantAgent
        .post(`/consultant/requests/${assignedRequest.id}/consultations/follow-up`)
        .type('form')
        .send({
          _csrf: csrf,
          date: slot.date,
          time: slot.time,
          durationMinutes: '90',
          price: '3000.50',
          placeId: place.id,
          locationDetails: 'https://meet.example.test/follow-up',
          clientNote: 'Обсудим результаты.',
        });

      expect(response.status).toBe(302);
      expect(response.headers.location).toMatch(/^\/consultant\/consultations\//);

      const consultation = await prisma.consultation.findFirst({
        where: { requestId: assignedRequest.id, type: 'FOLLOW_UP' },
      });
      expect(consultation).not.toBeNull();
      createdConsultationIds.push(consultation.id);
      expect(consultation.consultantId).toBe(secondConsultant.id);
      expect(consultation.durationMinutes).toBe(90);
      expect(Number(consultation.price)).toBeCloseTo(3000.5, 2);
      expect(consultation.paymentStatus).toBe('PENDING');
      expect(consultation.requiresCurrentConsultant).toBe(false);

      const assignedEmail = await consultationEmailCount(
        'CONSULTATION_ASSIGNED',
        secondConsultant.email,
      );
      expect(assignedEmail).toBe(1);

      const foreign = await consultantAgent.get(
        `/consultant/consultations/${consultation.id}`,
      );
      expect(foreign.status).toBe(404);
    } finally {
      if (otherIds.length > 0) {
        await prisma.user.updateMany({
          where: { id: { in: otherIds } },
          data: { isAvailable: true },
        });
      }
    }
  });

  it('запрещает пересечение расписания через exclusion constraint', async () => {
    await prisma.user.update({ where: { id: secondConsultant.id }, data: { isAvailable: true } });
    const start = new Date('2031-05-10T10:00:00.000Z');
    const end = new Date('2031-05-10T11:00:00.000Z');

    const first = await prisma.consultation.create({
      data: {
        requestId: assignedRequest.id,
        clientId: client.id,
        consultantId: secondConsultant.id,
        createdById: secondConsultant.id,
        serviceId: service.id,
        placeId: place.id,
        type: 'FOLLOW_UP',
        status: 'SCHEDULED',
        price: '1000.00',
        serviceTitle: service.title,
        format: place.format,
        placeName: place.name,
        durationMinutes: 60,
        startAt: start,
        endAt: end,
      },
    });
    createdConsultationIds.push(first.id);

    await expect(
      prisma.consultation.create({
        data: {
          requestId: assignedRequest.id,
          clientId: client.id,
          consultantId: secondConsultant.id,
          createdById: secondConsultant.id,
          serviceId: service.id,
          placeId: place.id,
          type: 'FOLLOW_UP',
          status: 'SCHEDULED',
          price: '1000.00',
          serviceTitle: service.title,
          format: place.format,
          placeName: place.name,
          durationMinutes: 60,
          startAt: new Date('2031-05-10T10:30:00.000Z'),
          endAt: new Date('2031-05-10T11:30:00.000Z'),
        },
      }),
    ).rejects.toBeTruthy();
  });

  it('завершает, отменяет и отмечает консультацию как несостоявшуюся', async () => {
    await prisma.user.update({ where: { id: consultant.id }, data: { isAvailable: true } });
    const now = Date.now();
    const past = await prisma.consultation.create({
      data: {
        requestId: assignedRequest.id,
        clientId: client.id,
        consultantId: consultant.id,
        createdById: consultant.id,
        serviceId: service.id,
        placeId: place.id,
        type: 'FOLLOW_UP',
        status: 'SCHEDULED',
        price: '0.00',
        paymentStatus: 'NOT_REQUIRED',
        serviceTitle: service.title,
        format: place.format,
        placeName: place.name,
        durationMinutes: 60,
        startAt: new Date(now - 20 * 60 * 1000),
        endAt: new Date(now + 40 * 60 * 1000),
      },
    });
    createdConsultationIds.push(past.id);

    const completed = await consultantAgent
      .post(`/consultant/consultations/${past.id}/complete`)
      .type('form')
      .send({ _csrf: csrf });
    expect(completed.status).toBe(302);

    const completedRow = await prisma.consultation.findUnique({ where: { id: past.id } });
    expect(completedRow.status).toBe('COMPLETED');
    expect(completedRow.completedAt).not.toBeNull();
    expect(await consultationEmailCount('CONSULTATION_COMPLETED', client.email)).toBe(1);

    const future = localSlot(5, 12);
    const created = await consultantAgent
      .post(`/consultant/requests/${assignedRequest.id}/consultations/follow-up`)
      .type('form')
      .send({
        _csrf: csrf,
        date: future.date,
        time: future.time,
        durationMinutes: '60',
        price: '0',
        placeId: place.id,
        locationDetails: 'https://meet.example.test/cancel',
        clientNote: '',
        requiresCurrentConsultant: 'on',
      });
    expect(created.status).toBe(302);
    const cancelRow = await prisma.consultation.findFirst({
      where: {
        requestId: assignedRequest.id,
        type: 'FOLLOW_UP',
        status: 'SCHEDULED',
        startAt: { gt: new Date() },
        consultantId: consultant.id,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(cancelRow).not.toBeNull();
    createdConsultationIds.push(cancelRow.id);

    const cancelled = await consultantAgent
      .post(`/consultant/consultations/${cancelRow.id}/cancel`)
      .type('form')
      .send({ _csrf: csrf, reason: 'Клиент попросил перенести встречу.' });
    expect(cancelled.status).toBe(302);

    const cancelledRow = await prisma.consultation.findUnique({ where: { id: cancelRow.id } });
    expect(cancelledRow.status).toBe('CANCELLED_BY_CONSULTANT');
    expect(cancelledRow.cancellationReason).toContain('перенести');
    expect(cancelledRow.cancelledById).toBe(consultant.id);
    expect(await consultationEmailCount('CONSULTATION_CANCELLED', client.email)).toBeGreaterThanOrEqual(1);

    const noShow = await prisma.consultation.create({
      data: {
        requestId: assignedRequest.id,
        clientId: client.id,
        consultantId: consultant.id,
        createdById: consultant.id,
        serviceId: service.id,
        placeId: place.id,
        type: 'FOLLOW_UP',
        status: 'SCHEDULED',
        price: '0.00',
        paymentStatus: 'NOT_REQUIRED',
        serviceTitle: service.title,
        format: place.format,
        placeName: place.name,
        durationMinutes: 60,
        startAt: new Date(now + 3 * 24 * 60 * 60 * 1000),
        endAt: new Date(now + 3 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000),
      },
    });
    createdConsultationIds.push(noShow.id);

    const noShowResponse = await consultantAgent
      .post(`/consultant/consultations/${noShow.id}/no-show`)
      .type('form')
      .send({ _csrf: csrf, reason: 'Клиент не вышел на связь.' });
    expect(noShowResponse.status).toBe(302);

    const noShowRow = await prisma.consultation.findUnique({ where: { id: noShow.id } });
    expect(noShowRow.status).toBe('NO_SHOW');
    expect(noShowRow.noShowReason).toContain('не вышел');
    expect(await consultationEmailCount('CONSULTATION_NO_SHOW', client.email)).toBe(1);
  });

  it('хранит внутренние заметки и не раскрывает их клиенту', async () => {
    const consultation = await prisma.consultation.findFirst({
      where: { requestId: assignedRequest.id, type: 'INTRODUCTORY' },
    });

    const response = await consultantAgent
      .post(`/consultant/consultations/${consultation.id}/notes`)
      .type('form')
      .send({ _csrf: csrf, body: 'Внутренняя заметка по клиенту.' });
    expect(response.status).toBe(302);

    const note = await prisma.consultantNote.findFirst({
      where: { consultationId: consultation.id, authorId: consultant.id },
    });
    expect(note).not.toBeNull();
    expect(note.body).toContain('Внутренняя');

    const clientAgent = request.agent(app);
    await loginAgent(clientAgent, client.email, 'Password123!');
    const page = await clientAgent
      .get(`/client/consultations/${consultation.id}`)
      .expect(200);
    expect(page.text).not.toContain('Внутренняя заметка');
  });
});
