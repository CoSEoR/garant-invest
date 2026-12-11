import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { hashToken } from '../src/utils/tokens.js';
import {
  cleanupTestData,
  createTestUser,
  getCsrfToken,
  loginAgent,
  prisma,
  testEmail,
} from './helpers.js';
import { issueActivationForUser } from '../src/services/userService.js';
import { requestPasswordReset } from '../src/services/authService.js';

beforeAll(async () => {
  await cleanupTestData();
});

afterAll(async () => {
  await cleanupTestData();
  await prisma.$disconnect();
});

describe('Аутентификация и аккаунт', () => {
  it('выполняет вход по email и по телефону', async () => {
    const email = testEmail('login');
    const phone = '+79990001122';
    await createTestUser({ email, phone, password: 'Password123!' });

    const emailAgent = request.agent(app);
    const emailLogin = await loginAgent(emailAgent, email, 'Password123!');
    expect(emailLogin.status).toBe(302);
    expect(emailLogin.headers.location).toBe('/client');
    await emailAgent.get('/client').expect(200);

    const phoneAgent = request.agent(app);
    const phoneLogin = await loginAgent(phoneAgent, '8 999 000-11-22', 'Password123!');
    expect(phoneLogin.status).toBe(302);
    expect(phoneLogin.headers.location).toBe('/client');
  });

  it('отклоняет неверный пароль', async () => {
    const email = testEmail('badpass');
    await createTestUser({ email, password: 'Password123!' });

    const agent = request.agent(app);
    const response = await loginAgent(agent, email, 'WrongPassword!');
    expect(response.status).toBe(401);
    expect(response.text).toContain('Неверный email/телефон или пароль');
  });

  it('активирует клиента по одноразовому токену и сохраняет часовой пояс', async () => {
    const email = testEmail('activate');
    const user = await createTestUser({
      status: 'PENDING',
      email,
      firstName: 'Анна',
      lastName: 'Иванова',
    });

    const issued = await issueActivationForUser(user.id);
    expect(issued.ok).toBe(true);
    expect(issued.type).toBe('ACTIVATION');

    const storedToken = await prisma.token.findFirst({
      where: { userId: user.id, type: 'ACTIVATION' },
    });
    expect(storedToken.tokenHash).toBe(hashToken(issued.rawToken));
    expect(storedToken.tokenHash).not.toBe(issued.rawToken);

    const agent = request.agent(app);
    await agent.get(`/auth/activate/${issued.rawToken}`).expect(200);

    const csrf = await getCsrfToken(agent, `/auth/activate/${issued.rawToken}`);
    const activated = await agent
      .post(`/auth/activate/${issued.rawToken}`)
      .type('form')
      .send({
        _csrf: csrf,
        password: 'NewPassword123!',
        confirmPassword: 'NewPassword123!',
        timezone: 'Asia/Yekaterinburg',
      });

    expect(activated.status).toBe(302);
    expect(activated.headers.location).toBe('/client');
    await agent.get('/client').expect(200);

    const updated = await prisma.user.findUnique({ where: { id: user.id } });
    expect(updated.status).toBe('ACTIVE');
    expect(updated.timezone).toBe('Asia/Yekaterinburg');
    expect(updated.activatedAt).toBeInstanceOf(Date);
    expect(updated.passwordHash).not.toBe('NewPassword123!');

    const reused = await request.agent(app).get(`/auth/activate/${issued.rawToken}`);
    expect(reused.status).toBe(410);
  });

  it('активирует приглашённого консультанта и открывает панель консультанта', async () => {
    const email = testEmail('consultant-invite');
    const consultant = await createTestUser({
      role: 'CONSULTANT',
      status: 'INVITED',
      email,
      firstName: 'Олег',
      lastName: 'Экспертов',
    });

    const issued = await issueActivationForUser(consultant.id);
    expect(issued.ok).toBe(true);
    expect(issued.type).toBe('CONSULTANT_INVITE');

    const storedToken = await prisma.token.findFirst({
      where: { userId: consultant.id, type: 'CONSULTANT_INVITE' },
    });
    const ttlMs = storedToken.expiresAt.getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);

    const agent = request.agent(app);
    const csrf = await getCsrfToken(agent, `/auth/activate/${issued.rawToken}`);
    const activated = await agent
      .post(`/auth/activate/${issued.rawToken}`)
      .type('form')
      .send({
        _csrf: csrf,
        password: 'ConsultantPassword123!',
        confirmPassword: 'ConsultantPassword123!',
        timezone: 'Europe/Kaliningrad',
      });

    expect(activated.status).toBe(302);
    expect(activated.headers.location).toBe('/consultant');
    await agent.get('/consultant').expect(200);
    await agent.get('/admin').expect(403);
    await agent.get('/client').expect(403);
  });

  it('сбрасывает пароль по токену с ограниченным сроком действия', async () => {
    const email = testEmail('reset');
    const user = await createTestUser({ email, password: 'OldPassword123!' });

    const reset = await requestPasswordReset(email);
    expect(reset.handled).toBe(true);
    expect(reset.type).toBe('PASSWORD_RESET');

    const token = await prisma.token.findFirst({
      where: { userId: user.id, type: 'PASSWORD_RESET' },
    });
    const ttlMs = token.expiresAt.getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(50 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(60 * 60 * 1000);

    const agent = request.agent(app);
    await agent.get(`/auth/reset-password/${reset.rawToken}`).expect(200);
    const csrf = await getCsrfToken(agent, `/auth/reset-password/${reset.rawToken}`);
    const changed = await agent
      .post(`/auth/reset-password/${reset.rawToken}`)
      .type('form')
      .send({
        _csrf: csrf,
        password: 'NewPassword456!',
        confirmPassword: 'NewPassword456!',
      });

    expect(changed.status).toBe(302);
    expect(changed.headers.location).toBe('/auth/login');

    const oldLogin = await loginAgent(request.agent(app), email, 'OldPassword123!');
    expect(oldLogin.status).toBe(401);

    const newLogin = await loginAgent(request.agent(app), email, 'NewPassword456!');
    expect(newLogin.status).toBe(302);

    const reused = await request.agent(app).get(`/auth/reset-password/${reset.rawToken}`);
    expect(reused.status).toBe(410);
  });

  it('для неактивированного клиента отправляет ссылку активации вместо сброса пароля', async () => {
    const email = testEmail('pending-reset');
    await createTestUser({ status: 'PENDING', email });

    const result = await requestPasswordReset(email);
    expect(result.handled).toBe(true);
    expect(result.type).toBe('ACTIVATION');
  });

  it('меняет пароль и инвалидирует остальные сессии', async () => {
    const email = testEmail('changepass');
    const phone = '+79990002233';
    await createTestUser({ email, phone, password: 'Password123!' });

    const firstAgent = request.agent(app);
    await loginAgent(firstAgent, email, 'Password123!').then((res) => expect(res.status).toBe(302));

    const secondAgent = request.agent(app);
    await loginAgent(secondAgent, phone, 'Password123!').then((res) => expect(res.status).toBe(302));

    await firstAgent.get('/client').expect(200);
    await secondAgent.get('/client').expect(200);

    const csrf = await getCsrfToken(firstAgent, '/account/password');
    const changed = await firstAgent
      .post('/account/password')
      .type('form')
      .send({
        _csrf: csrf,
        currentPassword: 'Password123!',
        newPassword: 'ChangedPassword123!',
        confirmPassword: 'ChangedPassword123!',
      });

    expect(changed.status).toBe(302);
    await firstAgent.get('/client').expect(200);

    const secondAfterChange = await secondAgent.get('/client');
    expect(secondAfterChange.status).toBe(302);
    expect(secondAfterChange.headers.location).toContain('/auth/login');

    const oldLogin = await loginAgent(request.agent(app), email, 'Password123!');
    expect(oldLogin.status).toBe(401);

    const newLogin = await loginAgent(request.agent(app), email, 'ChangedPassword123!');
    expect(newLogin.status).toBe(302);
  });

  it('сохраняет профиль и проверяет уникальность телефона', async () => {
    const email = testEmail('profile');
    const user = await createTestUser({ email, password: 'Password123!' });
    const phone = '+79990003344';
    await createTestUser({ email: testEmail('phone-owner'), phone });

    const agent = request.agent(app);
    await loginAgent(agent, email, 'Password123!');

    const csrf = await getCsrfToken(agent, '/account/profile');
    const updated = await agent
      .post('/account/profile')
      .type('form')
      .send({
        _csrf: csrf,
        lastName: 'Петрова',
        firstName: 'Мария',
        middleName: 'Сергеевна',
        phone: '',
        timezone: 'Asia/Novosibirsk',
      });

    expect(updated.status).toBe(302);
    const saved = await prisma.user.findUnique({ where: { id: user.id } });
    expect(saved.lastName).toBe('Петрова');
    expect(saved.firstName).toBe('Мария');
    expect(saved.timezone).toBe('Asia/Novosibirsk');

    const conflictCsrf = await getCsrfToken(agent, '/account/profile');
    const conflict = await agent
      .post('/account/profile')
      .type('form')
      .send({
        _csrf: conflictCsrf,
        lastName: 'Петрова',
        firstName: 'Мария',
        middleName: '',
        phone,
        timezone: 'Asia/Novosibirsk',
      });

    expect(conflict.status).toBe(422);
    expect(conflict.text).toContain('уже привязан к другому аккаунту');
  });

  it('блокирует пользователя через админку и завершает его сессии', async () => {
    const admin = await createTestUser({
      role: 'ADMIN',
      email: testEmail('admin'),
      password: 'AdminPassword123!',
    });
    const clientEmail = testEmail('blocked-client');
    const client = await createTestUser({
      email: clientEmail,
      password: 'Password123!',
    });

    const clientAgent = request.agent(app);
    await loginAgent(clientAgent, clientEmail, 'Password123!');
    await clientAgent.get('/client').expect(200);

    const adminAgent = request.agent(app);
    await loginAgent(adminAgent, admin.email, 'AdminPassword123!');
    await adminAgent.get('/admin/users').expect(200);

    const csrf = await getCsrfToken(adminAgent, '/admin/users');
    const blocked = await adminAgent
      .post(`/admin/users/${client.id}/block`)
      .type('form')
      .send({ _csrf: csrf });

    expect(blocked.status).toBe(302);

    const blockedUser = await prisma.user.findUnique({ where: { id: client.id } });
    expect(blockedUser.status).toBe('BLOCKED');

    const afterBlock = await clientAgent.get('/client');
    expect(afterBlock.status).toBe(302);
    expect(afterBlock.headers.location).toContain('/auth/login');

    const blockedLogin = await loginAgent(request.agent(app), clientEmail, 'Password123!');
    expect(blockedLogin.status).toBe(401);
    expect(blockedLogin.text).toContain('заблокирован');

    const unblockCsrf = await getCsrfToken(adminAgent, '/admin/users');
    const unblocked = await adminAgent
      .post(`/admin/users/${client.id}/unblock`)
      .type('form')
      .send({ _csrf: unblockCsrf });
    expect(unblocked.status).toBe(302);

    const loginAgain = await loginAgent(request.agent(app), clientEmail, 'Password123!');
    expect(loginAgain.status).toBe(302);
  });

  it('не даёт заблокировать собственный аккаунт администратора', async () => {
    const admin = await createTestUser({
      role: 'ADMIN',
      email: testEmail('admin-self'),
      password: 'AdminPassword123!',
    });

    const agent = request.agent(app);
    await loginAgent(agent, admin.email, 'AdminPassword123!');
    const csrf = await getCsrfToken(agent, '/admin/users');
    const response = await agent
      .post(`/admin/users/${admin.id}/block`)
      .type('form')
      .send({ _csrf: csrf });

    expect(response.status).toBe(302);
    const stored = await prisma.user.findUnique({ where: { id: admin.id } });
    expect(stored.status).toBe('ACTIVE');
  });

  it('защищает кабинеты от неавторизованного доступа', async () => {
    const response = await request(app).get('/client');
    expect(response.status).toBe(302);
    expect(response.headers.location).toContain('/auth/login');
  });
});
