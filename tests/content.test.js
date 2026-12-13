import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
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

const uploadedUrls = [];
const publicDir = fileURLToPath(new URL('../public', import.meta.url));

function uniquePhone() {
  const digits = crypto.randomInt(100_000_000, 999_999_999);
  return `+79${digits}`;
}

async function idempotencyKeyFromRequestPage(agent) {
  const page = await agent.get('/request').expect(200);
  const match = page.text.match(/name="idempotencyKey" value="([^"]+)"/);
  expect(match).not.toBeNull();
  const csrf = page.text.match(/name="csrf-token" content="([^"]+)"/);
  expect(csrf).not.toBeNull();
  return { idempotencyKey: match[1], csrf: csrf[1] };
}

async function removeFileWithRetry(file) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      await fs.unlink(file);
      return;
    } catch (error) {
      if (error.code === 'ENOENT') return;
      // Windows может ненадолго удерживать файл после ответа static-сервера.
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

beforeAll(async () => {
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
  for (const url of uploadedUrls) {
    const file = path.join(publicDir, url.replace(/^\//, ''));
    await removeFileWithRetry(file);
  }
  await prisma.$disconnect();
});

describe('Публичная часть и CMS (этап 3)', () => {
  it('показывает услуги из БД на главной и отдельной странице по slug', async () => {
    const suffix = uniqueSuffix();
    const service = await prisma.service.create({
      data: {
        slug: `test-svc-public-${suffix}`,
        title: `Публичная услуга ${suffix}`,
        description: 'Описание услуги для проверки публичного каталога из базы данных.',
        price: '3210.00',
        sortOrder: 1,
      },
    });

    const home = await request(app).get('/').expect(200);
    expect(home.text).toContain(service.title);
    expect(home.text).toContain(`/services/${service.slug}`);

    const page = await request(app).get(`/services/${service.slug}`).expect(200);
    expect(page.text).toContain(service.title);
    expect(page.text).toMatch(/3[\s\u00a0]210/);
    expect(page.text).toContain('Описание услуги для проверки публичного каталога');

    await prisma.service.update({
      where: { id: service.id },
      data: { isArchived: true },
    });

    await request(app).get(`/services/${service.slug}`).expect(404);
    const homeAfterArchive = await request(app).get('/').expect(200);
    expect(homeAfterArchive.text).not.toContain(service.title);
  });

  it('создаёт заявку через публичную форму, фиксирует согласие и не дублирует её', async () => {
    const suffix = uniqueSuffix();
    const consultant = await createTestUser({
      role: 'CONSULTANT',
      email: testEmail('request-consultant'),
      phone: uniquePhone(),
      firstName: 'Олег',
      lastName: 'Консультантов',
    });
    await prisma.user.update({
      where: { id: consultant.id },
      data: { isAvailable: true },
    });

    const service = await prisma.service.create({
      data: {
        slug: `test-svc-request-${suffix}`,
        title: `Услуга для заявки ${suffix}`,
        description: 'Описание услуги для формы заявки.',
        price: '1000.00',
      },
    });

    const agent = request.agent(app);
    const { idempotencyKey, csrf } = await idempotencyKeyFromRequestPage(agent);
    const email = testEmail('public-request');
    const phone = uniquePhone();
    const payload = {
      _csrf: csrf,
      idempotencyKey,
      lastName: 'Иванов',
      firstName: 'Иван',
      middleName: 'Иванович',
      email: email.toUpperCase(),
      phone: phone.replace('+7', '8 '),
      serviceId: service.id,
      description: 'Нужна консультация по оптимизации коммерческих процессов.',
      consent: 'on',
      timezone: 'Asia/Yekaterinburg',
    };

    const created = await agent.post('/request').type('form').send(payload);
    expect(created.status).toBe(302);
    expect(created.headers.location).toBe('/request/success');

    const success = await agent.get('/request/success').expect(200);
    expect(success.text).toContain('Заявка отправлена');

    const user = await prisma.user.findUnique({ where: { email } });
    expect(user).not.toBeNull();
    expect(user.role).toBe('CLIENT');
    expect(user.status).toBe('PENDING');
    expect(user.phone).toBe(phone);
    expect(user.timezone).toBe('Asia/Yekaterinburg');

    const requests = await prisma.request.findMany({
      where: { clientId: user.id },
      include: { consents: true, assignments: true },
    });
    expect(requests).toHaveLength(1);
    const requestRow = requests[0];
    expect(requestRow.status).toBe('ASSIGNED');
    expect(requestRow.email).toBe(email);
    expect(requestRow.phone).toBe(phone);
    expect(requestRow.serviceId).toBe(service.id);
    expect(requestRow.consents).toHaveLength(1);
    expect(requestRow.consents[0].documentType).toBe('PRIVACY_POLICY');
    expect(requestRow.consents[0].documentVersion).toBeTruthy();
    expect(requestRow.consents[0].ipAddress).toBeTruthy();
    expect(requestRow.assignments).toHaveLength(1);
    expect(requestRow.assignments[0].toConsultantId).toBe(requestRow.consultantId);
    expect(requestRow.assignments[0].changedById).toBeNull();

    const emails = await prisma.emailOutbox.findMany({ where: { toEmail: email } });
    expect(emails).toHaveLength(1);
    expect(emails[0].template).toBe('request-created');
    expect(emails[0].payload.link).toContain('/auth/activate/');
    expect(emails[0].payload.requestNumber).toBe(requestRow.number);

    const consultantEmails = await prisma.emailOutbox.findMany({
      where: { toEmail: consultant.email },
    });
    expect(
      consultantEmails.some((mail) => mail.template === 'request-assigned'),
    ).toBe(true);

    // Повторная отправка с тем же идемпотентным ключом не создаёт дубль.
    const duplicate = await agent.post('/request').type('form').send(payload);
    expect(duplicate.status).toBe(302);
    expect(duplicate.headers.location).toBe('/request/success');

    const requestCount = await prisma.request.count({ where: { clientId: user.id } });
    expect(requestCount).toBe(1);
    const userCount = await prisma.user.count({ where: { email } });
    expect(userCount).toBe(1);

    await prisma.service.delete({ where: { id: service.id } });
  });

  it('принимает заявку без описания вопроса', async () => {
    const agent = request.agent(app);
    const { idempotencyKey, csrf } = await idempotencyKeyFromRequestPage(agent);
    const email = testEmail('no-description');

    const response = await agent
      .post('/request')
      .type('form')
      .send({
        _csrf: csrf,
        idempotencyKey,
        lastName: 'Без',
        firstName: 'Описания',
        email,
        phone: uniquePhone(),
        consent: 'on',
      });

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('/request/success');

    const user = await prisma.user.findUnique({ where: { email } });
    expect(user).not.toBeNull();

    const requestRow = await prisma.request.findFirst({ where: { clientId: user.id } });
    expect(requestRow).not.toBeNull();
    expect(requestRow.description).toBe('');
  });

  it('отказывает при занятом телефоне и email сотрудника', async () => {
    const existingPhone = uniquePhone();
    await createTestUser({ email: testEmail('phone-owner'), phone: existingPhone });

    const agent = request.agent(app);
    const first = await idempotencyKeyFromRequestPage(agent);
    const phoneConflict = await agent
      .post('/request')
      .type('form')
      .send({
        _csrf: first.csrf,
        idempotencyKey: first.idempotencyKey,
        lastName: 'Петров',
        firstName: 'Пётр',
        email: testEmail('phone-conflict'),
        phone: existingPhone,
        description: 'Описание вопроса для проверки конфликта телефона.',
        consent: 'on',
      });
    expect(phoneConflict.status).toBe(422);
    expect(phoneConflict.text).toContain('уже привязан к другому аккаунту');

    const staffEmail = testEmail('staff-request');
    await createTestUser({ role: 'CONSULTANT', email: staffEmail, phone: uniquePhone() });

    const second = await idempotencyKeyFromRequestPage(agent);
    const staffConflict = await agent
      .post('/request')
      .type('form')
      .send({
        _csrf: second.csrf,
        idempotencyKey: second.idempotencyKey,
        lastName: 'Сидоров',
        firstName: 'Сидор',
        email: staffEmail,
        phone: uniquePhone(),
        description: 'Описание вопроса для проверки email сотрудника.',
        consent: 'on',
      });
    expect(staffConflict.status).toBe(422);
    expect(staffConflict.text).toContain('принадлежит сотруднику компании');
  });

  it('создаёт и архивирует услугу через админ-CMS', async () => {
    const admin = await createTestUser({
      role: 'ADMIN',
      email: testEmail('content-admin'),
      password: 'AdminPassword123!',
    });
    const agent = request.agent(app);
    await loginAgent(agent, admin.email, 'AdminPassword123!').then((res) =>
      expect(res.status).toBe(302),
    );

    const slug = `test-svc-admin-${uniqueSuffix()}`;
    const title = `Услуга из CMS ${slug}`;
    const csrf = await getCsrfToken(agent, '/admin/services/new');
    const created = await agent
      .post('/admin/services')
      .type('form')
      .send({
        _csrf: csrf,
        title,
        slug,
        description: 'Описание услуги, созданной через административную панель.',
        price: '2500,50',
        sortOrder: '15',
      });
    expect(created.status).toBe(302);

    const service = await prisma.service.findUnique({ where: { slug } });
    expect(service).not.toBeNull();
    expect(service.price.toString()).toBe('2500.5');
    expect(service.isArchived).toBe(false);

    const publicPage = await request(app).get(`/services/${slug}`).expect(200);
    expect(publicPage.text).toContain(title);

    const archiveCsrf = await getCsrfToken(agent, '/admin/services');
    const archived = await agent
      .post(`/admin/services/${service.id}/archive`)
      .type('form')
      .send({ _csrf: archiveCsrf });
    expect(archived.status).toBe(302);

    const archivedService = await prisma.service.findUnique({ where: { id: service.id } });
    expect(archivedService.isArchived).toBe(true);
    await request(app).get(`/services/${slug}`).expect(404);

    const unarchiveCsrf = await getCsrfToken(agent, '/admin/services');
    await agent
      .post(`/admin/services/${service.id}/unarchive`)
      .type('form')
      .send({ _csrf: unarchiveCsrf })
      .expect(302);

    const restored = await prisma.service.findUnique({ where: { id: service.id } });
    expect(restored.isArchived).toBe(false);

    await prisma.service.delete({ where: { id: service.id } });
  });

  it('конвертирует изображение в WebP, сохраняет его и санитизирует HTML статьи', async () => {
    const admin = await createTestUser({
      role: 'ADMIN',
      email: testEmail('article-admin'),
      password: 'AdminPassword123!',
    });
    const agent = request.agent(app);
    await loginAgent(agent, admin.email, 'AdminPassword123!').then((res) =>
      expect(res.status).toBe(302),
    );

    const slug = `test-article-${uniqueSuffix()}`;
    const csrf = await getCsrfToken(agent, '/admin/articles/new');
    const unsafeHtml = [
      '<h2>Практический заголовок</h2>',
      '<p><strong>Жирный</strong> <em>курсив</em> <u>подчёркнутый</u></p>',
      '<script>alert("xss")</script>',
      '<p onclick="alert(1)">Текст с обработчиком</p>',
      '<a href="javascript:alert(1)">опасная ссылка</a>',
    ].join('');

    const created = await agent
      .post('/admin/articles')
      .type('form')
      .send({
        _csrf: csrf,
        title: `Статья ${slug}`,
        slug,
        excerpt: 'Краткое описание тестовой статьи.',
        contentHtml: unsafeHtml,
        isPublished: 'on',
      });
    expect(created.status).toBe(302);

    const article = await prisma.article.findUnique({ where: { slug } });
    expect(article).not.toBeNull();
    expect(article.isPublished).toBe(true);
    expect(article.contentHtml).toContain('<h2>');
    expect(article.contentHtml).toContain('<strong>');
    expect(article.contentHtml).toContain('<em>');
    expect(article.contentHtml).toContain('<u>');
    expect(article.contentHtml).not.toContain('<script');
    expect(article.contentHtml).not.toContain('onclick');
    expect(article.contentHtml).not.toContain('javascript:');

    const publicArticle = await request(app).get(`/articles/${slug}`).expect(200);
    expect(publicArticle.text).toContain('Практический заголовок');
    expect(publicArticle.text).not.toContain('<script>alert');
    expect(publicArticle.text).not.toContain('onclick=');

    // Загрузка изображения: проверяется MIME, реальное содержимое и конвертация.
    const png = await sharp({
      create: {
        width: 4,
        height: 4,
        channels: 3,
        background: { r: 20, g: 120, b: 200 },
      },
    })
      .png()
      .toBuffer();

    const uploadCsrf = await getCsrfToken(agent, '/admin/articles/new');
    const uploaded = await agent
      .post('/admin/uploads/image')
      .set('x-csrf-token', uploadCsrf)
      .attach('image', png, { filename: 'sample.png', contentType: 'image/png' });
    expect(uploaded.status).toBe(201);
    expect(uploaded.body.url).toMatch(/^\/uploads\/article-.+\.webp$/);
    uploadedUrls.push(uploaded.body.url);

    const absolute = path.join(publicDir, uploaded.body.url.replace(/^\//, ''));
    const metadata = await sharp(await fs.readFile(absolute)).metadata();
    expect(metadata.format).toBe('webp');

    const served = await request(app).get(uploaded.body.url).expect(200);
    expect(served.headers['content-type']).toContain('image/webp');

    const updateCsrf = await getCsrfToken(agent, `/admin/articles/${article.id}/edit`);
    const updated = await agent
      .post(`/admin/articles/${article.id}`)
      .type('form')
      .send({
        _csrf: updateCsrf,
        title: article.title,
        slug: article.slug,
        excerpt: article.excerpt,
        contentHtml: `${article.contentHtml}<p><img src="${uploaded.body.url}" alt="Иллюстрация"></p>`,
        coverImageUrl: uploaded.body.url,
        isPublished: 'on',
      });
    expect(updated.status).toBe(302);

    const publicWithImage = await request(app).get(`/articles/${slug}`).expect(200);
    expect(publicWithImage.text).toContain(uploaded.body.url);
    expect(publicWithImage.text).toContain('Иллюстрация');

    const badCsrf = await getCsrfToken(agent, '/admin/articles/new');
    const badUpload = await agent
      .post('/admin/uploads/image')
      .set('x-csrf-token', badCsrf)
      .attach('image', Buffer.from('not an image'), {
        filename: 'bad.png',
        contentType: 'image/png',
      });
    expect(badUpload.status).toBe(422);
    expect(badUpload.body.error).toBeTruthy();

    const textCsrf = await getCsrfToken(agent, '/admin/articles/new');
    const textUpload = await agent
      .post('/admin/uploads/image')
      .set('x-csrf-token', textCsrf)
      .attach('image', Buffer.from('plain text'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      });
    expect(textUpload.status).toBe(422);

    const oversizedCsrf = await getCsrfToken(agent, '/admin/articles/new');
    const oversizedUpload = await agent
      .post('/admin/uploads/image')
      .set('x-csrf-token', oversizedCsrf)
      .attach('image', Buffer.alloc(5 * 1024 * 1024 + 1024, 1), {
        filename: 'big.png',
        contentType: 'image/png',
      });
    expect(oversizedUpload.status).toBe(422);
  });

  it('модерирует отзыв: публикует и снимает с публикации', async () => {
    const admin = await createTestUser({
      role: 'ADMIN',
      email: testEmail('review-admin'),
      password: 'AdminPassword123!',
    });
    const client = await createTestUser({ email: testEmail('review-client') });
    const consultant = await createTestUser({
      role: 'CONSULTANT',
      email: testEmail('review-consultant'),
    });

    const startAt = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const requestRow = await prisma.request.create({
      data: {
        clientId: client.id,
        consultantId: consultant.id,
        status: 'CLOSED',
        lastName: 'Клиентов',
        firstName: 'Иван',
        email: client.email,
        phone: '+79990001234',
        description: 'Завершённая консультация для проверки модерации отзыва.',
        idempotencyKey: crypto.randomUUID(),
      },
    });

    const consultation = await prisma.consultation.create({
      data: {
        requestId: requestRow.id,
        clientId: client.id,
        consultantId: consultant.id,
        createdById: consultant.id,
        type: 'FOLLOW_UP',
        status: 'COMPLETED',
        format: 'ONLINE',
        durationMinutes: 60,
        startAt,
        endAt: new Date(startAt.getTime() + 60 * 60 * 1000),
        completedAt: new Date(startAt.getTime() + 60 * 60 * 1000),
        paymentStatus: 'NOT_REQUIRED',
        price: '0.00',
      },
    });

    const comment = `Отзыв для модерации ${uniqueSuffix()}`;
    const review = await prisma.review.create({
      data: {
        consultationId: consultation.id,
        clientId: client.id,
        consultantId: consultant.id,
        clientName: 'Иван К.',
        consultantName: 'Пётр Э.',
        serviceTitle: 'Общая консультация',
        rating: 5,
        comment,
      },
    });

    const publicBefore = await request(app).get('/reviews').expect(200);
    expect(publicBefore.text).not.toContain(comment);

    const agent = request.agent(app);
    await loginAgent(agent, admin.email, 'AdminPassword123!').then((res) =>
      expect(res.status).toBe(302),
    );

    const csrf = await getCsrfToken(agent, '/admin/reviews');
    const approved = await agent
      .post(`/admin/reviews/${review.id}/moderate`)
      .type('form')
      .send({ _csrf: csrf, status: 'APPROVED' });
    expect(approved.status).toBe(302);

    const approvedReview = await prisma.review.findUnique({ where: { id: review.id } });
    expect(approvedReview.status).toBe('APPROVED');
    expect(approvedReview.publishedAt).toBeInstanceOf(Date);

    const publicAfter = await request(app).get('/reviews').expect(200);
    expect(publicAfter.text).toContain(comment);
    expect(publicAfter.text).toContain('Иван К.');

    const audit = await prisma.auditLog.findFirst({
      where: { entityType: 'Review', entityId: review.id, action: 'review.approved' },
    });
    expect(audit).not.toBeNull();

    const unpublishCsrf = await getCsrfToken(agent, '/admin/reviews?status=APPROVED');
    const unpublished = await agent
      .post(`/admin/reviews/${review.id}/moderate`)
      .type('form')
      .send({ _csrf: unpublishCsrf, status: 'UNPUBLISHED', reason: 'Проверка снятия' });
    expect(unpublished.status).toBe(302);

    const unpublishedReview = await prisma.review.findUnique({ where: { id: review.id } });
    expect(unpublishedReview.status).toBe('UNPUBLISHED');

    const publicFinal = await request(app).get('/reviews').expect(200);
    expect(publicFinal.text).not.toContain(comment);
  });

  it('меняет режим оплаты и версии документов в настройках', async () => {
    const admin = await createTestUser({
      role: 'ADMIN',
      email: testEmail('settings-admin'),
      password: 'AdminPassword123!',
    });

    const keys = [
      'payment.mode',
      'documents.privacy_policy.version',
      'documents.user_agreement.version',
    ];
    const before = await prisma.systemSetting.findMany({ where: { key: { in: keys } } });

    const agent = request.agent(app);
    await loginAgent(agent, admin.email, 'AdminPassword123!').then((res) =>
      expect(res.status).toBe(302),
    );

    const csrf = await getCsrfToken(agent, '/admin/settings');
    const saved = await agent
      .post('/admin/settings')
      .type('form')
      .send({
        _csrf: csrf,
        paymentMode: 'disabled',
        privacyPolicyVersion: 'test-1.1',
        userAgreementVersion: 'test-1.2',
      });
    expect(saved.status).toBe(302);

    const settings = await prisma.systemSetting.findMany({ where: { key: { in: keys } } });
    const map = new Map(settings.map((setting) => [setting.key, setting.value]));
    expect(String(map.get('documents.privacy_policy.version'))).toBe('test-1.1');
    expect(String(map.get('documents.user_agreement.version'))).toBe('test-1.2');

    const privacyPage = await request(app).get('/privacy').expect(200);
    expect(privacyPage.text).toContain('test-1.1');

    // Восстанавливаем исходные настройки, чтобы не влиять на другие проверки.
    for (const key of keys) {
      const original = before.find((setting) => setting.key === key);
      if (original) {
        await prisma.systemSetting.update({
          where: { key },
          data: { value: original.value },
        });
      } else {
        await prisma.systemSetting.deleteMany({ where: { key } });
      }
    }
  });
});
