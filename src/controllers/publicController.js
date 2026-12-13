import crypto from 'node:crypto';
import prisma from '../config/database.js';
import { clientIp } from '../utils/http.js';
import { parsePage } from '../utils/pagination.js';
import { publicRequestSchema } from '../validators/content.js';
import { formatZodError } from '../validators/format.js';
import {
  getPublicDocumentsMeta,
  getPublicServiceBySlug,
  getPublishedArticleBySlug,
  listApprovedReviews,
  listPublicServices,
  listPublishedArticles,
} from '../services/contentService.js';
import { createPublicRequest } from '../services/requestService.js';

const REQUEST_ERRORS = {
  invalid_email: 'Укажите корректный email.',
  invalid_phone: 'Укажите корректный телефон, например +7 999 123-45-67.',
  staff_email:
    'Этот email принадлежит сотруднику компании. Заявку оформить нельзя — войдите в аккаунт или свяжитесь с компанией по телефону.',
  blocked:
    'Аккаунт с этим email заблокирован. Свяжитесь с компанией, чтобы восстановить доступ.',
  phone_taken:
    'Этот телефон уже привязан к другому аккаунту. Войдите в существующий аккаунт или укажите другой номер.',
  invalid_service: 'Выбранная услуга больше не доступна. Выберите другую услугу.',
  email_taken: 'Аккаунт с этим email уже существует. Войдите в аккаунт или укажите другой email.',
};

function newIdempotencyKey() {
  return crypto.randomBytes(24).toString('hex');
}

function renderNotFound(res) {
  return res.status(404).render('public/404', {
    title: 'Страница не найдена',
  });
}

export async function home(req, res) {
  const [services, latestArticles, reviews] = await Promise.all([
    listPublicServices(),
    listPublishedArticles({ page: 1, pageSize: 3 }),
    listApprovedReviews({ page: 1, pageSize: 3 }),
  ]);

  res.render('public/home', {
    title: 'Консалтинг для бизнеса',
    services,
    latestArticles: latestArticles.items,
    reviews: reviews.items,
  });
}

export async function servicePage(req, res) {
  const service = await getPublicServiceBySlug(req.params.slug);
  if (!service) {
    return renderNotFound(res);
  }

  return res.render('public/service', {
    title: service.title,
    service,
  });
}

export async function articlesPage(req, res) {
  const page = parsePage(req.query.page);
  const { items, pagination } = await listPublishedArticles({ page, pageSize: 9 });

  return res.render('public/articles', {
    title: 'Статьи',
    articles: items,
    pagination,
  });
}

export async function articlePage(req, res) {
  const article = await getPublishedArticleBySlug(req.params.slug);
  if (!article) {
    return renderNotFound(res);
  }

  return res.render('public/article', {
    title: article.title,
    article,
    pageDescription: article.excerpt ?? undefined,
  });
}

export async function reviewsPage(req, res) {
  const page = parsePage(req.query.page);
  const { items, pagination } = await listApprovedReviews({ page, pageSize: 12 });

  return res.render('public/reviews', {
    title: 'Отзывы клиентов',
    reviews: items,
    pagination,
  });
}

export function aboutPage(req, res) {
  res.render('public/about', {
    title: 'О компании',
  });
}

export async function privacyPage(req, res) {
  const { privacyPolicyVersion } = await getPublicDocumentsMeta();
  res.render('public/privacy', {
    title: 'Политика конфиденциальности',
    documentVersion: privacyPolicyVersion,
  });
}

export async function userAgreementPage(req, res) {
  const { userAgreementVersion } = await getPublicDocumentsMeta();
  res.render('public/user-agreement', {
    title: 'Пользовательское соглашение',
    documentVersion: userAgreementVersion,
  });
}

async function requestFormData(req, overrides = {}) {
  const services = await listPublicServices();
  const requested = typeof req.query.service === 'string' ? req.query.service : '';
  const preselected = requested
    ? services.find((service) => service.slug === requested || service.id === requested)
    : null;

  const form = {
    lastName: req.user?.lastName ?? '',
    firstName: req.user?.firstName ?? '',
    middleName: req.user?.middleName ?? '',
    email: req.user?.email ?? '',
    phone: req.user?.phone ?? '',
    serviceId: preselected?.id ?? '',
    description: '',
    timezone: req.user?.timezone ?? '',
    idempotencyKey: newIdempotencyKey(),
    ...overrides,
  };

  return { services, form };
}

export async function showRequestForm(req, res) {
  const { services, form } = await requestFormData(req);
  res.render('public/request', {
    title: 'Заявка на консультацию',
    services,
    form,
  });
}

export async function submitRequest(req, res) {
  const parsed = publicRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    const { services, form } = await requestFormData(req, {
      ...req.body,
      idempotencyKey:
        typeof req.body?.idempotencyKey === 'string' && req.body.idempotencyKey.length > 0
          ? req.body.idempotencyKey
          : newIdempotencyKey(),
    });

    return res.status(422).render('public/request', {
      title: 'Заявка на консультацию',
      services,
      form,
      error: formatZodError(parsed.error),
    });
  }

  const result = await createPublicRequest(parsed.data, {
    ipAddress: clientIp(req),
    userAgent: req.get('user-agent') ?? null,
  });

  if (!result.ok) {
    const { services, form } = await requestFormData(req, {
      ...req.body,
      idempotencyKey: parsed.data.idempotencyKey,
    });

    return res.status(422).render('public/request', {
      title: 'Заявка на консультацию',
      services,
      form,
      error: REQUEST_ERRORS[result.code] ?? 'Не удалось отправить заявку. Попробуйте ещё раз.',
    });
  }

  req.session.requestSubmission = {
    number: result.request.number,
    duplicate: Boolean(result.duplicate),
  };

  return res.redirect('/request/success');
}

export function requestSuccess(req, res) {
  const submission = req.session?.requestSubmission;
  if (!submission) {
    return res.redirect('/request');
  }

  delete req.session.requestSubmission;

  return res.render('public/request-success', {
    title: 'Заявка отправлена',
    requestNumber: submission.number,
    duplicate: submission.duplicate,
  });
}

export async function health(req, res) {
  const startedAt = process.hrtime.bigint();

  try {
    await prisma.$queryRaw`SELECT 1`;
    const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;

    res.status(200).json({
      status: 'ok',
      database: 'up',
      uptimeSeconds: Math.round(process.uptime()),
      latencyMs: Math.round(latencyMs * 100) / 100,
      timestamp: new Date().toISOString(),
      env: process.env.NODE_ENV || 'development',
    });
  } catch {
    res.status(503).json({
      status: 'error',
      database: 'down',
      timestamp: new Date().toISOString(),
    });
  }
}

export default {
  home,
  servicePage,
  articlesPage,
  articlePage,
  reviewsPage,
  aboutPage,
  privacyPage,
  userAgreementPage,
  showRequestForm,
  submitRequest,
  requestSuccess,
  health,
};
