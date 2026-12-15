import { z } from 'zod';

const optionalCheckbox = () =>
  z.preprocess(
    (value) => ['on', '1', 'true', 'yes', 'checked'].includes(String(value).toLowerCase()),
    z.boolean(),
  );

const durationField = ({ min, step, message }) =>
  z.preprocess(
    (value) => (value === undefined || value === null || String(value).trim() === '' ? 60 : value),
    z.coerce
      .number({ error: 'Укажите продолжительность' })
      .int('Продолжительность — целое число минут')
      .min(min, message)
      .max(480, 'Продолжительность не должна превышать 8 часов')
      .refine((value) => value % step === 0, {
        message: `Продолжительность должна быть кратна ${step} минутам`,
      }),
  );

const dateField = z
  .string({ error: 'Укажите дату' })
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Укажите дату в формате ГГГГ-ММ-ДД');

const timeField = z
  .string({ error: 'Укажите время' })
  .trim()
  .regex(/^\d{2}:\d{2}$/, 'Укажите время в формате ЧЧ:ММ');

const placeField = z.uuid({ error: 'Выберите место проведения' });

const locationField = z
  .string({ error: 'Укажите ссылку, телефон или адрес' })
  .trim()
  .min(1, 'Укажите ссылку, телефон или адрес')
  .max(500, 'Слишком длинное значение');

const clientNoteField = z
  .string()
  .trim()
  .max(2000, 'Примечание слишком длинное')
  .optional()
  .default('');

export const introductoryConsultationSchema = z.object({
  date: dateField,
  time: timeField,
  durationMinutes: durationField({
    min: 30,
    step: 30,
    message: 'Минимальная продолжительность — 30 минут',
  }),
  placeId: placeField,
  locationDetails: locationField,
  clientNote: clientNoteField,
});

export const followUpConsultationSchema = z.object({
  date: dateField,
  time: timeField,
  durationMinutes: durationField({
    min: 30,
    step: 30,
    message: 'Минимальная продолжительность повторной консультации — 30 минут',
  }),
  price: z.preprocess(
    (value) => {
      const raw = String(value ?? '').replace(',', '.').trim();
      return raw === '' ? undefined : raw;
    },
    z.coerce
      .number({ error: 'Укажите стоимость' })
      .min(0, 'Стоимость не может быть отрицательной')
      .max(9_999_999.99, 'Стоимость слишком большая')
      .optional(),
  ),
  placeId: placeField,
  locationDetails: locationField,
  clientNote: clientNoteField,
  requiresCurrentConsultant: optionalCheckbox(),
});

export const consultationReasonSchema = z.object({
  reason: z
    .string({ error: 'Укажите причину' })
    .trim()
    .min(1, 'Укажите причину')
    .max(2000, 'Причина слишком длинная'),
});

/** Клиент может отменить консультацию без причины; поле необязательное. */
export const clientCancellationSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(2000, 'Причина слишком длинная')
    .optional()
    .default(''),
});

export const consultationNoteSchema = z.object({
  body: z
    .string({ error: 'Добавьте текст заметки' })
    .trim()
    .min(1, 'Добавьте текст заметки')
    .max(5000, 'Заметка слишком длинная'),
});

export default {
  introductoryConsultationSchema,
  followUpConsultationSchema,
  consultationReasonSchema,
  clientCancellationSchema,
  consultationNoteSchema,
};
