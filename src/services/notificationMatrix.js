/**
 * Каркас матрицы email-уведомлений из §2.11 ТЗ.
 *
 * Каждое событие описывает:
 * - recipients — роли получателей;
 * - template — HTML-шаблон в views/emails;
 * - subject — функция, собирающая тему письма из payload;
 * - stage — этап разработки, на котором событие подключается к бизнес-операции;
 * - ready — событие уже используется в коде.
 *
 * enqueueNotification() проверяет событие по этой матрице, поэтому новым
 * бизнес-операциям достаточно добавить событие и шаблон, не меняя воркер.
 */
export const NOTIFICATION_EVENTS = Object.freeze({
  REQUEST_CREATED: {
    recipients: ['CLIENT'],
    template: 'request-created',
    stage: 4,
    ready: false,
    description: 'Новая заявка оформлена (для нового клиента — со ссылкой активации)',
    subject: (payload) =>
      payload.requestNumber
        ? `Заявка №${payload.requestNumber} принята`
        : 'Ваша заявка принята',
  },
  REQUEST_ASSIGNED: {
    recipients: ['CONSULTANT'],
    template: 'request-assigned',
    stage: 4,
    ready: false,
    description: 'Новая заявка назначена консультанту',
    subject: (payload) =>
      payload.requestNumber
        ? `Вам назначена заявка №${payload.requestNumber}`
        : 'Вам назначена новая заявка',
  },
  REQUEST_STATUS_CHANGED: {
    recipients: ['CLIENT'],
    template: 'request-status-changed',
    stage: 4,
    ready: false,
    description: 'Статус заявки изменён (кроме назначения консультанта)',
    subject: (payload) =>
      payload.requestNumber
        ? `Статус заявки №${payload.requestNumber} изменён`
        : 'Статус заявки изменён',
  },
  ACTIVATION_RESEND: {
    recipients: ['CLIENT'],
    template: 'activation',
    stage: 2,
    ready: true,
    description: 'Повторная отправка приглашения активировать аккаунт',
    subject: () => 'Активация аккаунта Garant Invest',
  },
  CONSULTANT_INVITE: {
    recipients: ['CONSULTANT'],
    template: 'consultant-invite',
    stage: 2,
    ready: true,
    description: 'Приглашение консультанта с установкой пароля',
    subject: () => 'Приглашение в Garant Invest',
  },
  PASSWORD_RESET: {
    recipients: ['CLIENT', 'CONSULTANT', 'ADMIN'],
    template: 'password-reset',
    stage: 2,
    ready: true,
    description: 'Восстановление пароля',
    subject: () => 'Восстановление пароля Garant Invest',
  },
  CONSULTATION_CREATED: {
    recipients: ['CLIENT'],
    template: 'consultation-created',
    stage: 5,
    ready: false,
    description: 'Создана консультация',
    subject: (payload) =>
      payload.consultationNumber
        ? `Консультация №${payload.consultationNumber} создана`
        : 'Для вас создана консультация',
  },
  CONSULTATION_ASSIGNED: {
    recipients: ['CONSULTANT'],
    template: 'consultation-assigned',
    stage: 5,
    ready: false,
    description: 'Консультация назначена другому консультанту',
    subject: (payload) =>
      payload.consultationNumber
        ? `Вам назначена консультация №${payload.consultationNumber}`
        : 'Вам назначена консультация',
  },
  CONSULTATION_CANCELLED: {
    recipients: ['CLIENT', 'CONSULTANT'],
    template: 'consultation-cancelled',
    stage: 6,
    ready: false,
    description: 'Консультация отменена',
    subject: (payload) =>
      payload.consultationNumber
        ? `Консультация №${payload.consultationNumber} отменена`
        : 'Консультация отменена',
  },
  CONSULTATION_PAID: {
    recipients: ['CLIENT'],
    template: 'consultation-paid',
    stage: 7,
    ready: false,
    description: 'Консультация оплачена',
    subject: () => 'Оплата консультации получена',
  },
  PAYMENT_REFUNDED: {
    recipients: ['CLIENT'],
    template: 'payment-refunded',
    stage: 7,
    ready: false,
    description: 'Оплата возвращена',
    subject: () => 'Возврат оплаты консультации',
  },
  CONSULTATION_REMINDER: {
    recipients: ['CLIENT'],
    template: 'consultation-reminder',
    stage: 5,
    ready: false,
    description: 'Напоминание о консультации (за 24 часа / за 1 час)',
    subject: (payload) =>
      payload.reminderType === 'H1'
        ? 'Напоминание: консультация через час'
        : 'Напоминание: консультация завтра',
  },
  CONSULTATION_NO_SHOW: {
    recipients: ['CLIENT'],
    template: 'consultation-no-show',
    stage: 5,
    ready: false,
    description: 'Консультация не состоялась',
    subject: () => 'Консультация не состоялась',
  },
  CONSULTATION_COMPLETED: {
    recipients: ['CLIENT'],
    template: 'consultation-completed',
    stage: 5,
    ready: false,
    description: 'Завершение консультации и приглашение оставить отзыв',
    subject: () => 'Спасибо за консультацию — оставьте отзыв',
  },
  REVIEW_SUBMITTED_ADMIN: {
    recipients: ['ADMIN'],
    template: 'review-submitted-admin',
    stage: 8,
    ready: false,
    description: 'Новый отзыв поступил на модерацию',
    subject: (payload) =>
      payload.rating ? `Новый отзыв на модерацию (оценка ${payload.rating})` : 'Новый отзыв на модерацию',
  },
  REVIEW_REJECTED: {
    recipients: ['CLIENT'],
    template: 'review-rejected',
    stage: 8,
    ready: false,
    description: 'Отзыв отклонён (при необходимости — ссылка на редактирование)',
    subject: () => 'Ваш отзыв требует доработки',
  },
});

export function getNotificationEvent(eventKey) {
  return NOTIFICATION_EVENTS[eventKey] ?? null;
}

export function notificationSubject(eventKey, payload = {}) {
  const event = getNotificationEvent(eventKey);
  if (!event) {
    throw new Error(`Неизвестное событие уведомления: ${eventKey}`);
  }
  return event.subject(payload);
}

export function supportedRecipientRoles(eventKey) {
  return getNotificationEvent(eventKey)?.recipients ?? [];
}
