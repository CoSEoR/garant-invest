import { formatInTimeZone } from 'date-fns-tz';
import { ru } from 'date-fns/locale';
import config from '../config/env.js';

const DEFAULT_TIMEZONE = config.defaultTimezone;

function toValidDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function safeTimezone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.length === 0) {
    return DEFAULT_TIMEZONE;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Форматирует дату/время в часовом поясе получателя письма.
 * Понимает Date, ISO-строку и timestamp из JSON-поля payload.
 */
export function formatDateTime(value, timeZone, pattern = 'd MMMM yyyy, HH:mm') {
  const date = toValidDate(value);
  if (!date) {
    return '';
  }
  return formatInTimeZone(date, safeTimezone(timeZone), pattern, { locale: ru });
}

export function formatDate(value, timeZone) {
  return formatDateTime(value, timeZone, 'd MMMM yyyy');
}

export function formatTime(value, timeZone) {
  return formatDateTime(value, timeZone, 'HH:mm');
}

export function formatDateRange(start, end, timeZone) {
  const startDate = toValidDate(start);
  const endDate = toValidDate(end);
  if (!startDate) {
    return '';
  }
  const datePart = formatInTimeZone(startDate, safeTimezone(timeZone), 'd MMMM yyyy', {
    locale: ru,
  });
  const startPart = formatInTimeZone(startDate, safeTimezone(timeZone), 'HH:mm');
  if (!endDate) {
    return `${datePart}, ${startPart}`;
  }
  const endPart = formatInTimeZone(endDate, safeTimezone(timeZone), 'HH:mm');
  return `${datePart}, ${startPart}–${endPart}`;
}

/**
 * Возвращает читаемую подпись часового пояса, например «Europe/Moscow (UTC+03:00)».
 */
export function formatTimezoneLabel(timeZone) {
  const zone = safeTimezone(timeZone);
  try {
    const part = new Intl.DateTimeFormat('ru-RU', {
      timeZone: zone,
      timeZoneName: 'longOffset',
    })
      .formatToParts(new Date())
      .find((item) => item.type === 'timeZoneName');
    if (!part || part.value === 'GMT') {
      return zone;
    }
    return `${zone} (${part.value.replace('GMT', 'UTC')})`;
  } catch {
    return zone;
  }
}

export function formatPayloadDateTime(payload, field, pattern = 'd MMMM yyyy, HH:mm') {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  return formatDateTime(payload[field], payload.timezone, pattern);
}

export { toValidDate, safeTimezone };
