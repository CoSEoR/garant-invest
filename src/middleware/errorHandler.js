import config from '../config/env.js';

export function notFound(req, res) {
  if (wantsJson(req)) {
    res.status(404).json({ error: 'Not Found', path: req.originalUrl });
    return;
  }

  res.status(404).render('public/404', {
    title: 'Страница не найдена',
  });
}

export function errorHandler(error, req, res, _next) {
  const status = Number(error.status || error.statusCode) || 500;
  const isServerError = status >= 500;

  if (isServerError) {
    req.log?.error({ err: error }, 'Необработанная ошибка');
  } else {
    req.log?.warn({ err: error }, 'Ошибка запроса');
  }

  if (res.headersSent) {
    return;
  }

  const message = isServerError && config.isProduction
    ? 'Внутренняя ошибка сервера'
    : error.message || 'Внутренняя ошибка сервера';

  if (wantsJson(req)) {
    res.status(status).json({ error: message, status });
    return;
  }

  res.status(status).render('public/error', {
    title: isServerError ? 'Ошибка сервера' : 'Запрос отклонён',
    status,
    message,
  });
}

function wantsJson(req) {
  if (req.path.startsWith('/api/')) {
    return true;
  }
  return req.accepts(['html', 'json']) === 'json';
}

export default { notFound, errorHandler };
