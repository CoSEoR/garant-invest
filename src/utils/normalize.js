const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export function normalizeEmail(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const email = value.trim().toLowerCase();
  return email.length > 0 ? email : null;
}

/**
 * Приводит телефон к формату E.164.
 * Поддерживает российские номера в форматах 8XXXXXXXXXX, 7XXXXXXXXXX,
 * +7XXXXXXXXXX и 10-значные номера, начинающиеся с 9.
 */
export function normalizePhone(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const raw = value.trim();
  if (raw.length === 0) {
    return null;
  }

  const digits = raw.replace(/\D/g, '');
  if (digits.length === 0) {
    return null;
  }

  let normalized;

  if (digits.length === 11 && digits.startsWith('8')) {
    normalized = `+7${digits.slice(1)}`;
  } else if (digits.length === 11 && digits.startsWith('7')) {
    normalized = `+${digits}`;
  } else if (digits.length === 10 && digits.startsWith('9')) {
    normalized = `+7${digits}`;
  } else if (raw.startsWith('+')) {
    normalized = `+${digits}`;
  } else if (digits.length >= 8 && digits.length <= 15) {
    normalized = `+${digits}`;
  } else {
    return null;
  }

  return E164_REGEX.test(normalized) ? normalized : null;
}

export function isUuid(value) {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function normalizeIdentifier(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.includes('@')) {
    const email = normalizeEmail(trimmed);
    return email ? { type: 'email', value: email } : null;
  }

  const phone = normalizePhone(trimmed);
  return phone ? { type: 'phone', value: phone } : null;
}
