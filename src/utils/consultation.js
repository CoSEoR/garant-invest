import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

export const CONSULTATION_TYPE_LABELS = Object.freeze({
  INTRODUCTORY: 'Вводная',
  FOLLOW_UP: 'Повторная',
});

export const CONSULTATION_STATUS_LABELS = Object.freeze({
  SCHEDULED: 'Запланирована',
  COMPLETED: 'Завершена',
  CANCELLED_BY_CLIENT: 'Отменена клиентом',
  CANCELLED_BY_CONSULTANT: 'Отменена консультантом',
  NO_SHOW: 'Не состоялась',
});

export const CONSULTATION_STATUS_TONES = Object.freeze({
  SCHEDULED: 'bg-sky-50 text-sky-800 border-sky-200',
  COMPLETED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CANCELLED_BY_CLIENT: 'bg-rose-50 text-rose-800 border-rose-200',
  CANCELLED_BY_CONSULTANT: 'bg-rose-50 text-rose-800 border-rose-200',
  NO_SHOW: 'bg-amber-50 text-amber-800 border-amber-200',
});

export const CONSULTATION_FORMAT_LABELS = Object.freeze({
  ONLINE: 'Онлайн',
  PHONE: 'По телефону',
  IN_PERSON: 'Личная встреча',
});

export const PAYMENT_STATUS_LABELS = Object.freeze({
  NOT_REQUIRED: 'Не требуется',
  PENDING: 'Ожидает оплаты',
  PAID: 'Оплачена',
  REFUNDED: 'Возвращена',
});

export const CONSULTATION_VIEWS = Object.freeze({
  upcoming: 'Предстоящие',
  completed: 'Завершённые',
  cancelled: 'Отменённые',
  no_show: 'Несостоявшиеся',
  all: 'Все',
});

/** Окно, в течение которого отмена клиента не даёт возврата оплаты. */
export const REFUND_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Клиент может отменить только собственную запланированную консультацию
 * до её начала.
 */
export function canCancelConsultation(consultation, now = new Date()) {
  if (!consultation) {
    return false;
  }
  return (
    consultation.status === 'SCHEDULED' &&
    new Date(consultation.startAt).getTime() > now.getTime()
  );
}

/**
 * Возврат при отмене клиентом выполняется только для оплаченной консультации
 * и только если до начала осталось более 24 часов.
 */
export function isRefundEligible(consultation, now = new Date()) {
  if (!consultation || consultation.paymentStatus !== 'PAID') {
    return false;
  }
  return new Date(consultation.startAt).getTime() - now.getTime() > REFUND_WINDOW_MS;
}

export function consultationStatusLabel(status) {
  return CONSULTATION_STATUS_LABELS[status] ?? status;
}

export function consultationTypeLabel(type) {
  return CONSULTATION_TYPE_LABELS[type] ?? type;
}

export function consultationFormatLabel(format) {
  return CONSULTATION_FORMAT_LABELS[format] ?? format;
}

export function paymentStatusLabel(status) {
  return PAYMENT_STATUS_LABELS[status] ?? status;
}

/**
 * Собирает timestamptz из локальных даты и времени в часовом поясе
 * консультанта. Возвращает null для несуществующей даты/времени.
 */
export function parseZonedDateTime(date, time, timeZone) {
  if (typeof date !== 'string' || typeof time !== 'string') {
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return null;
  }

  try {
    const local = `${date}T${time}`;
    const value = fromZonedTime(local, timeZone);
    if (Number.isNaN(value.getTime())) {
      return null;
    }
    const roundTrip = formatInTimeZone(value, timeZone, "yyyy-MM-dd'T'HH:mm");
    return roundTrip === local ? value : null;
  } catch {
    return null;
  }
}

export function formatPrice(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return '';
  }
  return number.toFixed(2);
}

export default {
  CONSULTATION_TYPE_LABELS,
  CONSULTATION_STATUS_LABELS,
  CONSULTATION_STATUS_TONES,
  CONSULTATION_FORMAT_LABELS,
  PAYMENT_STATUS_LABELS,
  CONSULTATION_VIEWS,
  REFUND_WINDOW_MS,
  canCancelConsultation,
  isRefundEligible,
  consultationStatusLabel,
  consultationTypeLabel,
  consultationFormatLabel,
  paymentStatusLabel,
  parseZonedDateTime,
  formatPrice,
};
