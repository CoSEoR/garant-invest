import config from '../config/env.js';

export function isValidTimezone(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) {
    return false;
  }

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function sanitizeTimezone(value, fallback = config.defaultTimezone) {
  return isValidTimezone(value) ? value : fallback;
}
