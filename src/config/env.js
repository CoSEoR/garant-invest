import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({
  path: fileURLToPath(new URL('../../.env', import.meta.url)),
  quiet: true,
});

const booleanFromEnv = (defaultValue) =>
  z
    .preprocess(
      (value) => (value === undefined || value === '' ? String(defaultValue) : value),
      z.enum(['true', 'false']),
    )
    .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.url().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL обязателен'),
  SESSION_SECRET: z
    .string()
    .min(32, 'SESSION_SECRET должен содержать не менее 32 символов'),
  SESSION_COOKIE_SECURE: booleanFromEnv(false),
  TRUST_PROXY: booleanFromEnv(false),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  DEFAULT_TIMEZONE: z.string().min(1).default('Europe/Moscow'),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  // Альтернативные имена переменных из задания; используются, если SMTP_* не заданы.
  SENDERMAIL: z.string().optional(),
  SENDERMAILPASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),

  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),

  PAYMENT_GATEWAY_ENABLED: booleanFromEnv(true),
  PAYMENT_MODE_DEFAULT: z.enum(['robokassa', 'mock', 'disabled']).default('mock'),
  ROBOKASSA_MERCHANT_LOGIN: z.string().optional(),
  ROBOKASSA_PASSWORD1: z.string().optional(),
  ROBOKASSA_PASSWORD2: z.string().optional(),
  ROBOKASSA_TEST_MODE: booleanFromEnv(true),
  PAYMENT_RESULT_URL: z.string().optional(),
  PAYMENT_SUCCESS_URL: z.string().optional(),
  PAYMENT_FAIL_URL: z.string().optional(),

  UPLOAD_DIR: z.string().min(1).default('public/uploads'),
  UPLOAD_MAX_SIZE_MB: z.coerce.number().int().positive().default(5),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Некорректная конфигурация окружения:\n${details}`);
}

const env = parsed.data;

const smtpUser = env.SMTP_USER || env.SENDERMAIL || null;
const smtpPassword = env.SMTP_PASSWORD || env.SENDERMAILPASSWORD || null;
const smtpHost = env.SMTP_HOST || null;
const smtpSecure = env.SMTP_SECURE
  ? env.SMTP_SECURE === 'true'
  : env.SMTP_PORT === 465;
const mailFrom = env.MAIL_FROM || (smtpUser ? `Garant Invest <${smtpUser}>` : null);

export const config = Object.freeze({
  nodeEnv: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  isTest: env.NODE_ENV === 'test',
  isDevelopment: env.NODE_ENV === 'development',
  port: env.PORT,
  appUrl: env.APP_URL,
  databaseUrl: env.DATABASE_URL,
  sessionSecret: env.SESSION_SECRET,
  sessionCookieSecure: env.SESSION_COOKIE_SECURE,
  trustProxy: env.TRUST_PROXY,
  logLevel: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  defaultTimezone: env.DEFAULT_TIMEZONE,
  smtp: {
    host: smtpHost,
    port: env.SMTP_PORT,
    secure: smtpSecure,
    user: smtpUser,
    password: smtpPassword,
    from: mailFrom,
    configured: Boolean(smtpHost && smtpUser && smtpPassword),
  },
  admin: {
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
  },
  payment: {
    gatewayEnabled: env.PAYMENT_GATEWAY_ENABLED,
    modeDefault: env.PAYMENT_MODE_DEFAULT,
    robokassa: {
      merchantLogin: env.ROBOKASSA_MERCHANT_LOGIN,
      password1: env.ROBOKASSA_PASSWORD1,
      password2: env.ROBOKASSA_PASSWORD2,
      testMode: env.ROBOKASSA_TEST_MODE,
      resultUrl: env.PAYMENT_RESULT_URL,
      successUrl: env.PAYMENT_SUCCESS_URL,
      failUrl: env.PAYMENT_FAIL_URL,
    },
  },
  uploads: {
    dir: env.UPLOAD_DIR,
    maxSizeMb: env.UPLOAD_MAX_SIZE_MB,
  },
});

export default config;
