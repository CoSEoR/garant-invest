import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ejs from 'ejs';
import config from '../config/env.js';
import {
  formatDate,
  formatDateTime,
  formatDateRange,
  formatTime,
  formatTimezoneLabel,
} from '../utils/datetime.js';

const emailsDir = fileURLToPath(new URL('../../views/emails/', import.meta.url));
const TEMPLATE_NAME_PATTERN = /^[a-z0-9-]+$/;

/**
 * Значения по умолчанию для необязательных полей payload. EJS работает в
 * strict-режиме к переменным, поэтому шаблон не должен падать из-за
 * отсутствующего, но необязательного поля.
 */
const DEFAULT_PAYLOAD = Object.freeze({
  firstName: null,
  requestNumber: null,
  link: null,
  description: null,
  serviceTitle: null,
  clientName: null,
  statusLabel: null,
  comment: null,
  consultationNumber: null,
  startAt: null,
  endAt: null,
  timezone: config.defaultTimezone,
  consultantName: null,
  formatLabel: null,
  placeName: null,
  locationDetails: null,
  price: null,
  paymentLink: null,
  clientNote: null,
  cancellationReason: null,
  cancelledByLabel: null,
  refunded: false,
  amount: null,
  paidAt: null,
  refundedAt: null,
  reminderType: null,
  reason: null,
  rating: null,
  heading: null,
  title: null,
  intro: null,
  message: null,
  actionText: null,
  preheader: null,
  emailTitle: null,
});

/**
 * Превращает HTML письма в простой текстовый вариант для почтовых клиентов,
 * которые не показывают HTML.
 */
export function htmlToText(html) {
  return String(html)
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|tr|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function renderEmail(template, payload = {}) {
  if (typeof template !== 'string' || !TEMPLATE_NAME_PATTERN.test(template)) {
    throw new Error(`Некорректное имя email-шаблона: ${template}`);
  }

  const data = {
    ...DEFAULT_PAYLOAD,
    ...payload,
    payload: { ...DEFAULT_PAYLOAD, ...payload },
    appName: 'Garant Invest',
    appUrl: config.appUrl,
    currentYear: new Date().getFullYear(),
    formatDate,
    formatDateTime,
    formatTime,
    formatDateRange,
    formatTimezoneLabel,
  };

  const content = await ejs.renderFile(path.join(emailsDir, `${template}.ejs`), data);
  const html = await ejs.renderFile(path.join(emailsDir, 'layout.ejs'), {
    ...data,
    title: data.emailTitle || data.title || data.heading || 'Уведомление',
    content,
  });

  return { html, text: htmlToText(html) };
}

export default { renderEmail, htmlToText };
