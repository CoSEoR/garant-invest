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

4. Применить миграции и заполнить базу начальными данными:

   ```bash
   npm run db:migrate
   npm run db:seed
   ```

   Seed создаёт первого администратора из `ADMIN_EMAIL` / `ADMIN_PASSWORD`,
   базовые настройки, демо-услуги и места проведения. Повторный запуск
   безопасен: существующие записи не перезаписываются.

5. Запустить приложение в режиме разработки:

   ```bash
   npm run dev
   ```

Приложение будет доступно по адресу <http://localhost:3000>.
`npm run dev` собирает CSS/JS через Vite (watch) и перезапускает сервер при
изменении файлов.

## Аутентификация (этап 1)

- Вход по email или телефону: `/auth/login`.
- Активация клиента и установка пароля консультанта: `/auth/activate/:token`.
- Восстановление пароля: `/auth/forgot-password` (токен действует 1 час).
- Смена пароля и профиль: `/account/password`, `/account/profile`.
- Кабинеты: `/client`, `/consultant`, `/admin`.
- Администратор управляет блокировкой и повторной выдачей ссылок активации
  на `/admin/users`.

На этапе 1 письма ещё не отправляются. Ссылки активации/сброса пароля
пишутся в лог приложения, а в dev-режиме ссылка повторной активации также
показывается администратору. Отправка через `email_outbox` появится на этапе 2.

Пароли хранятся только в виде bcrypt-хешей, токены — в виде SHA-256-хешей.
Блокировка пользователя и смена пароля увеличивают `session_version` и
удаляют активные серверные сессии.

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
| `npm run db:seed` | Начальные данные (админ, настройки, услуги, места) |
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
