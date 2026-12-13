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
- multer, sharp, sanitize-html (изображения и HTML статей)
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

Пароли хранятся только в виде bcrypt-хешей, токены — в виде SHA-256-хешей.
Блокировка пользователя и смена пароля увеличивают `session_version` и
удаляют активные серверные сессии.

## Email-очередь (этап 2)

- Письма не отправляются синхронно: бизнес-операция пишет запись в
  `email_outbox` в той же транзакции, что и изменения данных.
- Планировщик `node-cron` раз в минуту забирает пачку через
  `FOR UPDATE SKIP LOCKED`, отправляет Nodemailer/SMTP и фиксирует результат.
- Для временных ошибок SMTP используется экспоненциальная задержка и до
  5 попыток; исчерпанные письма остаются в статусе `FAILED` с текстом ошибки.
- Уникальный `idempotency_key` не даёт создать/отправить письмо дважды при
  повторном запуске операции или планировщика.
- HTML-шаблоны лежат в `views/emails/`; даты в письмах форматируются в
  часовом поясе получателя (IANA, поле `users.timezone`).
- Матрица событий §2.11 — `src/services/notificationMatrix.js`; сейчас
  подключены активация/приглашение, сброс пароля и события заявок (этап 3),
  остальные события добавляются на соответствующих этапах без изменения воркера.

## Публичный сайт и CMS (этап 3)

- Публичные страницы: главная с каталогом услуг из БД, страницы услуг по slug,
  статьи и отдельная статья, отзывы, «О компании», политика конфиденциальности
  и пользовательское соглашение.
- Форма заявки `/request`: серверная валидация, нормализация email и телефона
  в E.164, маска телефона (IMask), необязательное описание вопроса,
  идемпотентный ключ (POST/Redirect/GET), ограничение частоты, запись
  согласия с версией документа, автоматическое назначение доступного
  консультанта и письма в `email_outbox` в одной транзакции.
- Новому клиенту создаётся неактивированный аккаунт и отправляется объединённое
  письмо с номером заявки и ссылкой активации. Существующему активному клиенту
  приходит только подтверждение заявки.
- Админ-CMS: `/admin/services` (создание, редактирование, архивирование вместо
  удаления), `/admin/articles` (HTML-редактор, изображения JPEG/PNG/WebP до 5 МБ
  с проверкой MIME и конвертацией в WebP через sharp, санитизация HTML),
  `/admin/reviews` (модерация и снятие с публикации), `/admin/settings`
  (режим оплаты и версии документов).
- Загруженные изображения сохраняются в `public/uploads` и отдаются статикой.

## Проверки

- `GET /health` — состояние приложения и подключения к БД.
- `npm test` — smoke-, auth-, email- и content-тесты Vitest + Supertest.
- Настройки SMTP берутся из `.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
  `SMTP_USER`/`SENDERMAIL`, `SMTP_PASSWORD`/`SENDERMAILPASSWORD`, `MAIL_FROM`).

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
