export function safeRedirectPath(value, fallback = '/') {
  if (typeof value !== 'string') {
    return fallback;
  }
  const path = value.trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) {
    return fallback;
  }
  return path;
}

export function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || null;
}
