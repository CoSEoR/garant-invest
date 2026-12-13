import { z } from 'zod';

const emptyToUndefined = (value) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalCheckbox = () =>
  z.preprocess(
    (value) => ['on', '1', 'true', 'yes', 'checked'].includes(String(value).toLowerCase()),
    z.boolean(),
  );

const checkbox = (message) =>
  z.preprocess(
    (value) => ['on', '1', 'true', 'yes', 'checked'].includes(String(value).toLowerCase()),
    z.boolean().refine((value) => value === true, { message }),
  );

export const publicRequestSchema = z.object({
  lastName: z
    .string({ error: 'Укажите фамилию' })
    .trim()
    .min(1, 'Укажите фамилию')
    .max(100, 'Фамилия слишком длинная'),
  firstName: z
    .string({ error: 'Укажите имя' })
    .trim()
    .min(1, 'Укажите имя')
    .max(100, 'Имя слишком длинное'),
  middleName: z
    .string()
    .trim()
    .max(100, 'Отчество слишком длинное')
    .optional()
    .default(''),
  email: z
    .string({ error: 'Укажите email' })
    .trim()
    .min(1, 'Укажите email')
    .max(255, 'Email слишком длинный')
    .email('Укажите корректный email'),
  phone: z
    .string({ error: 'Укажите телефон' })
    .trim()
    .min(1, 'Укажите телефон')
    .max(30, 'Телефон слишком длинный'),
  serviceId: z.preprocess(
    emptyToUndefined,
    z.uuid('Некорректная услуга').optional(),
  ),
  description: z
    .string({ error: 'Опишите вопрос' })
    .trim()
    .max(5000, 'Описание слишком длинное')
    .optional()
    .default(''),
  consent: checkbox('Необходимо согласие на обработку персональных данных'),
  idempotencyKey: z
    .string({ error: 'Форма устарела, обновите страницу' })
    .trim()
    .regex(/^[A-Za-z0-9_-]{16,64}$/, 'Форма устарела, обновите страницу'),
  timezone: z.string().trim().max(64).optional().default(''),
});

export const serviceFormSchema = z.object({
  title: z
    .string({ error: 'Укажите название' })
    .trim()
    .min(2, 'Укажите название услуги')
    .max(200, 'Название слишком длинное'),
  slug: z
    .string()
    .trim()
    .max(160, 'Slug слишком длинный')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug: только латиница, цифры и дефис')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  description: z
    .string({ error: 'Укажите описание' })
    .trim()
    .min(10, 'Опишите услугу подробнее')
    .max(5000, 'Описание слишком длинное'),
  price: z.preprocess(
    (value) => String(value ?? '').replace(',', '.').trim(),
    z.coerce
      .number({ error: 'Укажите стоимость' })
      .min(0, 'Стоимость не может быть отрицательной')
      .max(9_999_999.99, 'Стоимость слишком большая'),
  ),
  sortOrder: z.preprocess(
    (value) => (String(value ?? '').trim() === '' ? 0 : value),
    z.coerce.number().int('Порядок — целое число').min(-10_000).max(10_000),
  ),
});

export const articleFormSchema = z.object({
  title: z
    .string({ error: 'Укажите заголовок' })
    .trim()
    .min(2, 'Укажите заголовок')
    .max(300, 'Заголовок слишком длинный'),
  slug: z
    .string()
    .trim()
    .max(160, 'Slug слишком длинный')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug: только латиница, цифры и дефис')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  excerpt: z
    .string()
    .trim()
    .max(500, 'Краткое описание слишком длинное')
    .optional()
    .default(''),
  contentHtml: z
    .string({ error: 'Добавьте текст статьи' })
    .trim()
    .min(1, 'Добавьте текст статьи')
    .max(200_000, 'Текст статьи слишком длинный'),
  coverImageUrl: z
    .string()
    .trim()
    .max(500, 'Слишком длинный адрес обложки')
    .optional()
    .default(''),
  isPublished: optionalCheckbox(),
});

export const reviewModerationSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED', 'UNPUBLISHED'], {
    error: 'Некорректное действие модерации',
  }),
  reason: z.string().trim().max(2000, 'Причина слишком длинная').optional().default(''),
});

export const settingsSchema = z.object({
  paymentMode: z.enum(['robokassa', 'mock', 'disabled'], {
    error: 'Некорректный режим оплаты',
  }),
  privacyPolicyVersion: z.string().trim().max(50).optional().default(''),
  userAgreementVersion: z.string().trim().max(50).optional().default(''),
});

export default {
  publicRequestSchema,
  serviceFormSchema,
  articleFormSchema,
  reviewModerationSchema,
  settingsSchema,
};
