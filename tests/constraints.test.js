import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanupTestData,
  createTestUser,
  prisma,
  testEmail,
  uniqueSuffix,
} from './helpers.js';

let client;
let consultantOne;
let consultantTwo;
let service;
let serviceRequest;

const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  await cleanupTestData();

  client = await createTestUser({ email: testEmail('constraint-client') });
  consultantOne = await createTestUser({
    role: 'CONSULTANT',
    email: testEmail('constraint-consultant-1'),
    firstName: 'Иван',
    lastName: 'Консультантов',
  });
  consultantTwo = await createTestUser({
    role: 'CONSULTANT',
    email: testEmail('constraint-consultant-2'),
    firstName: 'Пётр',
    lastName: 'Экспертов',
  });

  service = await prisma.service.create({
    data: {
      slug: `test-svc-${uniqueSuffix()}`,
      title: 'Тестовая услуга',
      description: 'Описание тестовой услуги',
      price: '1000.00',
    },
  });

  serviceRequest = await prisma.request.create({
    data: {
      clientId: client.id,
      consultantId: consultantOne.id,
      serviceId: service.id,
      status: 'ASSIGNED',
      lastName: 'Клиентов',
      firstName: 'Клиент',
      email: client.email,
      phone: '+79995556677',
      description: 'Тестовое обращение',
      idempotencyKey: crypto.randomUUID(),
    },
  });
});

afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

function consultationData({
  consultantId = consultantOne.id,
  type = 'FOLLOW_UP',
  startAt,
  durationMinutes = 60,
} = {}) {
  return {
    requestId: serviceRequest.id,
    clientId: client.id,
    consultantId,
    createdById: consultantId,
    serviceId: service.id,
    type,
    format: 'ONLINE',
    durationMinutes,
    startAt,
    endAt: new Date(startAt.getTime() + durationMinutes * 60 * 1000),
    serviceTitle: service.title,
    price: '0.00',
    paymentStatus: 'NOT_REQUIRED',
  };
}

describe('Ограничения базы данных', () => {
  it('запрещает email в верхнем регистре и дубли email без учёта регистра', async () => {
    const lowerEmail = testEmail('case-email');
    await createTestUser({ email: lowerEmail });

    await expect(
      createTestUser({ email: lowerEmail.toUpperCase() }),
    ).rejects.toThrow();

    await expect(
      createTestUser({ email: lowerEmail }),
    ).rejects.toThrow();
  });

  it('обеспечивает уникальность нормализованного телефона', async () => {
    const phone = '+79990007788';
    await createTestUser({ email: testEmail('phone-a'), phone });

    await expect(
      createTestUser({ email: testEmail('phone-b'), phone }),
    ).rejects.toThrow();
  });

  it('запрещает отрицательную стоимость услуги', async () => {
    await expect(
      prisma.service.create({
        data: {
          slug: `test-svc-negative-${uniqueSuffix()}`,
          title: 'Отрицательная',
          description: 'Не должна создаться',
          price: '-1.00',
        },
      }),
    ).rejects.toThrow();
  });

  it('допускает только одну вводную консультацию на заявку', async () => {
    const startAt = new Date(Date.now() + 24 * HOUR);

    await prisma.consultation.create({
      data: consultationData({ type: 'INTRODUCTORY', startAt }),
    });

    await expect(
      prisma.consultation.create({
        data: consultationData({
          type: 'INTRODUCTORY',
          startAt: new Date(startAt.getTime() + 2 * HOUR),
          consultantId: consultantTwo.id,
        }),
      }),
    ).rejects.toThrow();
  });

  it('запрещает пересечение запланированных консультаций консультанта', async () => {
    const startAt = new Date(Date.now() + 72 * HOUR);

    await prisma.consultation.create({
      data: consultationData({ startAt }),
    });

    await expect(
      prisma.consultation.create({
        data: consultationData({
          startAt: new Date(startAt.getTime() + 30 * 60 * 1000),
          durationMinutes: 30,
        }),
      }),
    ).rejects.toThrow();

    // Встык по времени — допустимо.
    const adjacentStart = new Date(startAt.getTime() + 60 * 60 * 1000);
    const adjacent = await prisma.consultation.create({
      data: consultationData({ startAt: adjacentStart }),
    });
    expect(adjacent.id).toBeTruthy();
  });

  it('проверяет порядок времени и длительность консультации', async () => {
    const startAt = new Date(Date.now() + 120 * HOUR);

    await expect(
      prisma.consultation.create({
        data: {
          ...consultationData({ startAt }),
          endAt: new Date(startAt.getTime() - 1000),
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.consultation.create({
        data: consultationData({ startAt, durationMinutes: 0 }),
      }),
    ).rejects.toThrow();
  });

  it('проверяет оценку отзыва и уникальность отзыва на консультацию', async () => {
    const consultation = await prisma.consultation.findFirst({
      where: { requestId: serviceRequest.id, type: 'INTRODUCTORY' },
    });

    await expect(
      prisma.review.create({
        data: {
          consultationId: consultation.id,
          clientId: client.id,
          consultantId: consultantOne.id,
          clientName: 'Клиент К.',
          rating: 6,
          comment: 'Некорректная оценка',
        },
      }),
    ).rejects.toThrow();

    const review = await prisma.review.create({
      data: {
        consultationId: consultation.id,
        clientId: client.id,
        consultantId: consultantOne.id,
        clientName: 'Клиент К.',
        rating: 5,
        comment: 'Отличная консультация',
      },
    });
    expect(review.status).toBe('PENDING');

    await expect(
      prisma.review.create({
        data: {
          consultationId: consultation.id,
          clientId: client.id,
          clientName: 'Клиент К.',
          rating: 4,
          comment: 'Повторный отзыв',
        },
      }),
    ).rejects.toThrow();
  });

  it('хранит даты с часовым поясом (timestamptz)', async () => {
    const rows = await prisma.$queryRaw`
      SELECT data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'consultations'
        AND column_name IN ('start_at', 'end_at', 'created_at')
    `;
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.data_type === 'timestamp with time zone')).toBe(true);
  });
});
