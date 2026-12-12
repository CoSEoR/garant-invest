import config from '../config/env.js';
import { logger } from '../config/logger.js';

const SETUP_TOKEN_TYPES = ['ACTIVATION', 'CONSULTANT_INVITE'];

export function buildTokenLink(rawToken, type) {
  const path = type === 'PASSWORD_RESET'
    ? `/auth/reset-password/${rawToken}`
    : `/auth/activate/${rawToken}`;
  return `${config.appUrl.replace(/\/$/, '')}${path}`;
}

/**
 * Дублирует ссылку с токеном в лог для ручной проверки в dev-режиме.
 * Основная доставка идёт через email_outbox (этап 2).
 */
export function logTokenLink(user, type, rawToken) {
  const link = buildTokenLink(rawToken, type);
  if (config.isProduction) {
    logger.debug({ email: user.email, tokenType: type, link }, 'Ссылка с токеном');
  } else {
    logger.info(
      { email: user.email, tokenType: type, link },
      'Ссылка с токеном (email будет добавлен на этапе 2)',
    );
  }
  return link;
}

export { SETUP_TOKEN_TYPES };
