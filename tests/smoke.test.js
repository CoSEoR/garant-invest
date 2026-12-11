import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import prisma from '../src/config/database.js';
import { sessionPool } from '../src/config/session.js';

afterAll(async () => {
  await prisma.$disconnect();
  await sessionPool.end();
});

describe('Каркас приложения', () => {
  it('отдаёт health-check с доступной базой данных', async () => {
    const response = await request(app).get('/health').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      database: 'up',
    });
    expect(response.body.timestamp).toBeTypeOf('string');
  });

  it('рендерит главную страницу с CSRF-токеном', async () => {
    const response = await request(app).get('/').expect(200);

    expect(response.text).toContain('Garant Invest');
    expect(response.text).toContain('csrf-token');
    expect(response.headers['content-type']).toContain('text/html');
  });

  it('возвращает 404 для неизвестной страницы', async () => {
    const response = await request(app).get('/no-such-page').expect(404);

    expect(response.text).toContain('Страница не найдена');
  });

  it('отклоняет POST без CSRF-токена', async () => {
    const response = await request(app)
      .post('/health')
      .type('form')
      .send({});

    expect(response.status).toBe(403);
  });

  it('пропускает POST с корректным CSRF-токеном до маршрутизации', async () => {
    const agent = request.agent(app);
    const page = await agent.get('/').expect(200);

    const match = page.text.match(/name="csrf-token" content="([^"]+)"/);
    expect(match).not.toBeNull();

    const response = await agent
      .post('/health')
      .type('form')
      .send({ _csrf: match[1] });

    // Маршрута POST /health нет, значит CSRF-проверка пройдена.
    expect(response.status).toBe(404);
  });
});
