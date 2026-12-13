import { setFlash } from '../middleware/flash.js';
import config from '../config/env.js';
import { clientIp } from '../utils/http.js';
import { isUuid } from '../utils/normalize.js';
import { parsePage } from '../utils/pagination.js';
import {
  articleFormSchema,
  reviewModerationSchema,
  serviceFormSchema,
  settingsSchema,
} from '../validators/content.js';
import { formatZodError } from '../validators/format.js';
import {
  createArticle,
  createService,
  deleteArticle,
  getArticleById,
  getServiceById,
  listAdminArticles,
  listAdminReviews,
  listAdminServices,
  moderateReview,
  setServiceArchived,
  updateArticle,
  updateService,
} from '../services/adminContentService.js';
import {
  getDocumentVersions,
  getPaymentMode,
  setDocumentVersions,
  setPaymentMode,
} from '../services/settingsService.js';
import {
  handleImageUpload,
  saveUploadedImageAsWebp,
} from '../services/uploadService.js';

// ---------------------------------------------------------------- Услуги

export async function servicesList(req, res) {
  const services = await listAdminServices();
  res.render('admin/services', {
    title: 'Управление услугами',
    services,
  });
}

export function serviceNewForm(req, res) {
  res.render('admin/service-form', {
    title: 'Новая услуга',
    mode: 'create',
    action: '/admin/services',
    service: null,
    form: { title: '', slug: '', description: '', price: '0.00', sortOrder: '0' },
  });
}

export async function createServiceAction(req, res) {
  const parsed = serviceFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).render('admin/service-form', {
      title: 'Новая услуга',
      mode: 'create',
      action: '/admin/services',
      service: null,
      form: req.body,
      error: formatZodError(parsed.error),
    });
  }

  const result = await createService(parsed.data, {
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  setFlash(req, 'success', `Услуга «${result.service.title}» создана.`);
  return res.redirect('/admin/services');
}

export async function serviceEditForm(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    return res.redirect('/admin/services');
  }

  const service = await getServiceById(id);
  if (!service) {
    setFlash(req, 'error', 'Услуга не найдена.');
    return res.redirect('/admin/services');
  }

  return res.render('admin/service-form', {
    title: 'Редактирование услуги',
    mode: 'edit',
    action: `/admin/services/${id}`,
    service,
    form: {
      title: service.title,
      slug: service.slug,
      description: service.description,
      price: String(service.price),
      sortOrder: String(service.sortOrder),
    },
  });
}

export async function updateServiceAction(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    return res.redirect('/admin/services');
  }

  const service = await getServiceById(id);
  if (!service) {
    setFlash(req, 'error', 'Услуга не найдена.');
    return res.redirect('/admin/services');
  }

  const parsed = serviceFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).render('admin/service-form', {
      title: 'Редактирование услуги',
      mode: 'edit',
      action: `/admin/services/${id}`,
      service,
      form: req.body,
      error: formatZodError(parsed.error),
    });
  }

  const result = await updateService(id, parsed.data, {
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    setFlash(req, 'error', 'Не удалось обновить услугу.');
    return res.redirect('/admin/services');
  }

  setFlash(req, 'success', 'Услуга сохранена.');
  return res.redirect('/admin/services');
}

export async function archiveServiceAction(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    return res.redirect('/admin/services');
  }

  const archived = req.path.endsWith('/archive') || req.body?.archived === '1';
  const result = await setServiceArchived(id, archived, {
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    setFlash(req, 'error', 'Услуга не найдена.');
  } else {
    setFlash(
      req,
      'success',
      archived
        ? 'Услуга архивирована и скрыта из публичного каталога.'
        : 'Услуга возвращена в каталог.',
    );
  }

  return res.redirect('/admin/services');
}

// ---------------------------------------------------------------- Статьи

export async function articlesList(req, res) {
  const page = parsePage(req.query.page);
  const { items, pagination } = await listAdminArticles({ page });

  res.render('admin/articles', {
    title: 'Управление статьями',
    articles: items,
    pagination,
  });
}

export function articleNewForm(req, res) {
  res.render('admin/article-form', {
    title: 'Новая статья',
    mode: 'create',
    action: '/admin/articles',
    article: null,
    form: {
      title: '',
      slug: '',
      excerpt: '',
      contentHtml: '',
      coverImageUrl: '',
      isPublished: false,
    },
  });
}

export async function createArticleAction(req, res) {
  const parsed = articleFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).render('admin/article-form', {
      title: 'Новая статья',
      mode: 'create',
      action: '/admin/articles',
      article: null,
      form: req.body,
      error: formatZodError(parsed.error),
    });
  }

  const result = await createArticle(parsed.data, {
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    return res.status(422).render('admin/article-form', {
      title: 'Новая статья',
      mode: 'create',
      action: '/admin/articles',
      article: null,
      form: req.body,
      error: 'Добавьте текст статьи.',
    });
  }

  setFlash(req, 'success', 'Статья создана.');
  return res.redirect('/admin/articles');
}

export async function articleEditForm(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    return res.redirect('/admin/articles');
  }

  const article = await getArticleById(id);
  if (!article) {
    setFlash(req, 'error', 'Статья не найдена.');
    return res.redirect('/admin/articles');
  }

  return res.render('admin/article-form', {
    title: 'Редактирование статьи',
    mode: 'edit',
    action: `/admin/articles/${id}`,
    article,
    form: {
      title: article.title,
      slug: article.slug,
      excerpt: article.excerpt ?? '',
      contentHtml: article.contentHtml,
      coverImageUrl: article.coverImageUrl ?? '',
      isPublished: article.isPublished,
    },
  });
}

export async function updateArticleAction(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    return res.redirect('/admin/articles');
  }

  const article = await getArticleById(id);
  if (!article) {
    setFlash(req, 'error', 'Статья не найдена.');
    return res.redirect('/admin/articles');
  }

  const parsed = articleFormSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).render('admin/article-form', {
      title: 'Редактирование статьи',
      mode: 'edit',
      action: `/admin/articles/${id}`,
      article,
      form: req.body,
      error: formatZodError(parsed.error),
    });
  }

  const result = await updateArticle(id, parsed.data, {
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    return res.status(422).render('admin/article-form', {
      title: 'Редактирование статьи',
      mode: 'edit',
      action: `/admin/articles/${id}`,
      article,
      form: req.body,
      error: 'Добавьте текст статьи.',
    });
  }

  setFlash(req, 'success', 'Статья сохранена.');
  return res.redirect('/admin/articles');
}

export async function deleteArticleAction(req, res) {
  const { id } = req.params;
  if (!isUuid(id)) {
    return res.redirect('/admin/articles');
  }

  const result = await deleteArticle(id, {
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  setFlash(
    req,
    result.ok ? 'success' : 'error',
    result.ok ? 'Статья удалена.' : 'Статья не найдена.',
  );
  return res.redirect('/admin/articles');
}

export async function uploadArticleImage(req, res) {
  handleImageUpload(req, res, async (error) => {
    if (error) {
      return res.status(error.status || 422).json({ error: error.message });
    }

    if (!req.file) {
      return res.status(422).json({ error: 'Выберите файл изображения.' });
    }

    try {
      const image = await saveUploadedImageAsWebp(req.file);
      return res.status(201).json({
        url: image.url,
        width: image.width,
        height: image.height,
        html: `<img src="${image.url}" alt="" width="${image.width}" height="${image.height}" />`,
      });
    } catch (uploadError) {
      return res.status(uploadError.status || 500).json({
        error: uploadError.message || 'Не удалось обработать изображение.',
      });
    }
  });
}

// ---------------------------------------------------------------- Отзывы

export async function reviewsList(req, res) {
  const status = typeof req.query.status === 'string' ? req.query.status : 'PENDING';
  const page = parsePage(req.query.page);
  const { items, pagination, status: currentStatus } = await listAdminReviews({ status, page });

  res.render('admin/reviews', {
    title: 'Модерация отзывов',
    reviews: items,
    pagination,
    status: currentStatus,
  });
}

export async function moderateReviewAction(req, res) {
  const { id } = req.params;
  const back = `/admin/reviews${typeof req.body?.status === 'string' ? `?status=${encodeURIComponent(req.body.status)}` : ''}`;

  if (!isUuid(id)) {
    setFlash(req, 'error', 'Отзыв не найден.');
    return res.redirect(back);
  }

  const parsed = reviewModerationSchema.safeParse(req.body);
  if (!parsed.success) {
    setFlash(req, 'error', formatZodError(parsed.error));
    return res.redirect(back);
  }

  const result = await moderateReview(id, parsed.data.status, {
    actorId: req.user.id,
    reason: parsed.data.reason,
    ipAddress: clientIp(req),
  });

  if (!result.ok) {
    const messages = {
      not_found: 'Отзыв не найден.',
      invalid_transition: 'Это действие недоступно в текущем статусе отзыва.',
      invalid_status: 'Некорректное действие модерации.',
    };
    setFlash(req, 'error', messages[result.code] ?? 'Не удалось изменить статус отзыва.');
    return res.redirect(back);
  }

  const labels = {
    APPROVED: 'Отзыв одобрен и опубликован.',
    REJECTED: 'Отзыв отклонён.',
    UNPUBLISHED: 'Отзыв снят с публикации.',
  };
  setFlash(req, 'success', labels[parsed.data.status]);
  return res.redirect(back);
}

// ---------------------------------------------------------------- Настройки

export async function settingsPage(req, res) {
  const [paymentMode, documents] = await Promise.all([
    getPaymentMode(),
    getDocumentVersions(),
  ]);

  res.render('admin/settings', {
    title: 'Настройки',
    paymentMode,
    documents,
    gatewayEnabled: config.payment.gatewayEnabled,
  });
}

export async function updateSettingsAction(req, res) {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    setFlash(req, 'error', formatZodError(parsed.error));
    return res.redirect('/admin/settings');
  }

  await setPaymentMode({
    mode: parsed.data.paymentMode,
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  await setDocumentVersions({
    privacyPolicy: parsed.data.privacyPolicyVersion,
    userAgreement: parsed.data.userAgreementVersion,
    actorId: req.user.id,
    ipAddress: clientIp(req),
  });

  setFlash(req, 'success', 'Настройки сохранены.');
  return res.redirect('/admin/settings');
}

export default {
  servicesList,
  serviceNewForm,
  createServiceAction,
  serviceEditForm,
  updateServiceAction,
  archiveServiceAction,
  articlesList,
  articleNewForm,
  createArticleAction,
  articleEditForm,
  updateArticleAction,
  deleteArticleAction,
  uploadArticleImage,
  reviewsList,
  moderateReviewAction,
  settingsPage,
  updateSettingsAction,
};
