# Garant Invest

Демонстрационная веб-система консалтинговой компании: публичный сайт, личные
кабинеты клиентов и консультантов, административная панель.

Реализация ведётся по этапам из `documentation/Dev_Plan.md` и
`documentation/Technical_Specification.md` (папка `documentation` в git не
входит).

## Стек

- Node.js, Express 5, EJS
- PostgreSQL, Prisma
- Tailwind CSS 4, Vite
- express-session + connect-pg-simple
- Helmet, csrf-csrf, express-rate-limit
- pino / pino-http
- Zod
- Vitest, Supertest

## Требования

- Node.js 20+
- PostgreSQL 14+

## Первый запуск

1. Установить зависимости:

   ```bash
   npm install
   ```

2. Создать базу данных (если ещё не создана):

   ```bash
   psql -U postgres -h localhost -c "CREATE DATABASE consulting;"
   ```

3. Скопировать `.env.example` в `.env` и указать реальные значения
   `DATABASE_URL` и `SESSION_SECRET`.

4. Применить миграции:

   ```bash
   npm run db:migrate
   ```

5. Запустить приложение в режиме разработки:

   ```bash
   npm run dev
   ```

Приложение будет доступно по адресу <http://localhost:3000>.
`npm run dev` собирает CSS/JS через Vite (watch) и перезапускает сервер при
изменении файлов.

## Проверки

- `GET /health` — состояние приложения и подключения к БД.
- `npm test` — smoke-тесты Vitest + Supertest.

## Скрипты

| Скрипт | Назначение |
| --- | --- |
| `npm run dev` | Vite watch + nodemon |
| `npm run build` | Сборка CSS/JS в `public/assets` |
| `npm start` | Запуск без nodemon (нужна сборка) |
| `npm run db:migrate` | `prisma migrate dev` |
| `npm run db:deploy` | `prisma migrate deploy` |
| `npm run db:studio` | Prisma Studio |
| `npm test` | Прогон тестов |

## Публикация (опционально)

Только при размещении за reverse proxy по HTTPS:

- `TRUST_PROXY=true`
- `SESSION_COOKIE_SECURE=true`
- корректный `APP_URL`

Для локальной разработки обе переменные должны оставаться `false`.

## Структура

```
prisma/          схема и миграции
src/config/      конфигурация, БД, сессии, логгер
src/middleware/  безопасность, ошибки, rate-limit
src/routes/      маршруты
src/controllers/ контроллеры
src/services/    бизнес-логика (следующие этапы)
views/           EJS-шаблоны
public/          статика и uploads
frontend/        исходники CSS/JS для Vite
tests/           Vitest + Supertest
```
