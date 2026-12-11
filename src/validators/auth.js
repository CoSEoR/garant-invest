import { z } from 'zod';

const passwordField = z
  .string({ error: 'Введите пароль' })
  .min(8, 'Пароль должен содержать не менее 8 символов')
  .max(128, 'Пароль слишком длинный');

const passwordConfirmation = z
  .string({ error: 'Подтвердите пароль' })
  .min(1, 'Подтвердите пароль');

export const loginSchema = z.object({
  identifier: z
    .string({ error: 'Укажите email или телефон' })
    .trim()
    .min(1, 'Укажите email или телефон')
    .max(255, 'Слишком длинное значение'),
  password: z
    .string({ error: 'Введите пароль' })
    .min(1, 'Введите пароль')
    .max(128, 'Пароль слишком длинный'),
  next: z.string().optional().default(''),
});

export const forgotPasswordSchema = z.object({
  email: z
    .string({ error: 'Укажите email' })
    .trim()
    .min(1, 'Укажите email')
    .max(255, 'Слишком длинный email'),
});

export const setPasswordSchema = z
  .object({
    password: passwordField,
    confirmPassword: passwordConfirmation,
    timezone: z.string().optional().default(''),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Пароли не совпадают',
    path: ['confirmPassword'],
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ error: 'Введите текущий пароль' })
      .min(1, 'Введите текущий пароль')
      .max(128, 'Пароль слишком длинный'),
    newPassword: passwordField,
    confirmPassword: passwordConfirmation,
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Пароли не совпадают',
    path: ['confirmPassword'],
  });

export const profileSchema = z.object({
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
  phone: z
    .string()
    .trim()
    .max(30, 'Телефон слишком длинный')
    .optional()
    .default(''),
  timezone: z
    .string({ error: 'Укажите часовой пояс' })
    .trim()
    .min(1, 'Укажите часовой пояс')
    .max(64, 'Некорректный часовой пояс'),
});
