import prisma from '../config/database.js';
import { isValidSlug, slugify, uniqueSlug } from '../utils/slug.js';
import { sanitizeArticleHtml } from '../utils/html.js';
import { buildPagination, ADMIN_PAGE_SIZE } from '../utils/pagination.js';
import { recordAudit } from './auditService.js';

function isUniqueViolation(error) {
  return error?.code === 'P2002';
}

function normalizePrice(value) {
  if (typeof value === 'number') {
    return value;
  }
  const normalized = String(value ?? '0').replace(',', '.').trim();
  return Number(normalized);
}

function normalizeCoverUrl(value) {
  const url = typeof value === 'string' ? value.trim() : '';
  if (!url) {
    return null;
  }
  if (
    url.startsWith('/uploads/') ||
    /^https?:\/\/[^\s]+$/i.test(url)
  ) {
    return url.slice(0, 500);
  }
  return null;
}

async function resolveUniqueSlug({ requested, fallback, excludeId = null, client = prisma }) {
  const existing = await client.service.findMany({
    where: excludeId ? { id: { not: excludeId } } : undefined,
    select: { slug: true },
  });
  const existingSlugs = new Set(existing.map((row) => row.slug));
  const base = requested && isValidSlug(requested) ? requested : slugify(fallback);
  return uniqueSlug(base || 'service', existingSlugs);
}

async function resolveUniqueArticleSlug({ requested, fallback, excludeId = null, client = prisma }) {
  const existing = await client.article.findMany({
    where: excludeId ? { id: { not: excludeId } } : undefined,
    select: { slug: true },
  });
  const existingSlugs = new Set(existing.map((row) => row.slug));
  const base = requested && isValidSlug(requested) ? requested : slugify(fallback);
  return uniqueSlug(base || 'article', existingSlugs);
}

// ---------------------------------------------------------------- Услуги

export async function listAdminServices() {
  return prisma.service.findMany({
    orderBy: [{ isArchived: 'asc' }, { sortOrder: 'asc' }, { title: 'asc' }],
    include: {
      _count: {
        select: { consultations: true, requests: true },
      },
    },
  });
}

export async function getServiceById(id) {
  return prisma.service.findUnique({ where: { id } });
}

export async function createService(data, { actorId, ipAddress = null } = {}) {
  const slug = await resolveUniqueSlug({
    requested: data.slug,
    fallback: data.title,
  });

  const service = await prisma.$transaction(async (tx) => {
    const created = await tx.service.create({
      data: {
        slug,
        title: data.title,
        description: data.description,
        price: normalizePrice(data.price),
        sortOrder: data.sortOrder ?? 0,
        isArchived: Boolean(data.isArchived),
      },
    });

    await recordAudit(
      {
        actorId,
        action: 'service.created',
        entityType: 'Service',
        entityId: created.id,
        metadata: { slug: created.slug, title: created.title },
        ipAddress,
      },
      tx,
    );

    return created;
  });

  return { ok: true, service };
}

export async function updateService(id, data, { actorId, ipAddress = null } = {}) {
  const existing = await prisma.service.findUnique({ where: { id } });
  if (!existing) {
    return { ok: false, code: 'not_found' };
  }

  const slug = await resolveUniqueSlug({
    requested: data.slug,
    fallback: data.title,
    excludeId: id,
  });

  const service = await prisma.$transaction(async (tx) => {
    const updated = await tx.service.update({
      where: { id },
      data: {
        slug,
        title: data.title,
        description: data.description,
        price: normalizePrice(data.price),
        sortOrder: data.sortOrder ?? existing.sortOrder,
      },
    });

    await recordAudit(
      {
        actorId,
        action: 'service.updated',
        entityType: 'Service',
        entityId: id,
        metadata: {
          previous: {
            slug: existing.slug,
            title: existing.title,
            price: String(existing.price),
          },
          next: { slug: updated.slug, title: updated.title, price: String(updated.price) },
        },
        ipAddress,
      },
      tx,
    );

    return updated;
  });

  return { ok: true, service };
}

export async function setServiceArchived(id, archived, { actorId, ipAddress = null } = {}) {
  const existing = await prisma.service.findUnique({ where: { id } });
  if (!existing) {
    return { ok: false, code: 'not_found' };
  }

  if (existing.isArchived === archived) {
    return { ok: true, service: existing };
  }

  const service = await prisma.$transaction(async (tx) => {
    const updated = await tx.service.update({
      where: { id },
      data: { isArchived: archived },
    });

    await recordAudit(
      {
        actorId,
        action: archived ? 'service.archived' : 'service.unarchived',
        entityType: 'Service',
        entityId: id,
        metadata: { slug: updated.slug, title: updated.title },
        ipAddress,
      },
      tx,
    );

    return updated;
  });

  return { ok: true, service };
}

// ---------------------------------------------------------------- Статьи

export async function listAdminArticles({ page = 1, pageSize = ADMIN_PAGE_SIZE } = {}) {
  const [total, items] = await Promise.all([
    prisma.article.count(),
    prisma.article.findMany({
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    items,
    pagination: buildPagination({ page, pageSize, total }),
  };
}

export async function getArticleById(id) {
  return prisma.article.findUnique({ where: { id } });
}

function normalizeArticleData(data) {
  return {
    title: data.title,
    excerpt: data.excerpt?.trim() ? data.excerpt.trim().slice(0, 500) : null,
    contentHtml: sanitizeArticleHtml(data.contentHtml),
    coverImageUrl: normalizeCoverUrl(data.coverImageUrl),
    isPublished: Boolean(data.isPublished),
  };
}

export async function createArticle(data, { actorId, ipAddress = null } = {}) {
  const normalized = normalizeArticleData(data);
  if (!normalized.contentHtml) {
    return { ok: false, code: 'empty_content' };
  }

  const slug = await resolveUniqueArticleSlug({
    requested: data.slug,
    fallback: data.title,
  });

  const article = await prisma.$transaction(async (tx) => {
    const created = await tx.article.create({
      data: {
        ...normalized,
        slug,
        publishedAt: normalized.isPublished ? new Date() : null,
      },
    });

    await recordAudit(
      {
        actorId,
        action: 'article.created',
        entityType: 'Article',
        entityId: created.id,
        metadata: { slug: created.slug, title: created.title, isPublished: created.isPublished },
        ipAddress,
      },
      tx,
    );

    return created;
  });

  return { ok: true, article };
}

export async function updateArticle(id, data, { actorId, ipAddress = null } = {}) {
  const existing = await prisma.article.findUnique({ where: { id } });
  if (!existing) {
    return { ok: false, code: 'not_found' };
  }

  const normalized = normalizeArticleData(data);
  if (!normalized.contentHtml) {
    return { ok: false, code: 'empty_content' };
  }

  const slug = await resolveUniqueArticleSlug({
    requested: data.slug,
    fallback: data.title,
    excludeId: id,
  });

  const publishedAt = normalized.isPublished
    ? existing.publishedAt ?? new Date()
    : existing.publishedAt;

  const article = await prisma.$transaction(async (tx) => {
    const updated = await tx.article.update({
      where: { id },
      data: {
        ...normalized,
        slug,
        publishedAt,
      },
    });

    await recordAudit(
      {
        actorId,
        action: 'article.updated',
        entityType: 'Article',
        entityId: id,
        metadata: {
          previous: { slug: existing.slug, title: existing.title },
          next: { slug: updated.slug, title: updated.title, isPublished: updated.isPublished },
        },
        ipAddress,
      },
      tx,
    );

    return updated;
  });

  return { ok: true, article };
}

export async function deleteArticle(id, { actorId, ipAddress = null } = {}) {
  const existing = await prisma.article.findUnique({ where: { id } });
  if (!existing) {
    return { ok: false, code: 'not_found' };
  }

  await prisma.$transaction(async (tx) => {
    await tx.article.delete({ where: { id } });
    await recordAudit(
      {
        actorId,
        action: 'article.deleted',
        entityType: 'Article',
        entityId: id,
        metadata: { slug: existing.slug, title: existing.title },
        ipAddress,
      },
      tx,
    );
  });

  return { ok: true, article: existing };
}

// ---------------------------------------------------------------- Отзывы

export async function listAdminReviews({ status = 'PENDING', page = 1, pageSize = ADMIN_PAGE_SIZE } = {}) {
  const allowed = ['PENDING', 'APPROVED', 'REJECTED', 'UNPUBLISHED'];
  const where = allowed.includes(status) ? { status } : {};

  const [total, items] = await Promise.all([
    prisma.review.count({ where }),
    prisma.review.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        consultation: {
          select: {
            id: true,
            startAt: true,
            type: true,
            status: true,
          },
        },
      },
    }),
  ]);

  return {
    items,
    pagination: buildPagination({ page, pageSize, total }),
    status,
  };
}

const REVIEW_TRANSITIONS = Object.freeze({
  APPROVED: { from: ['PENDING', 'UNPUBLISHED'], action: 'review.approved' },
  REJECTED: { from: ['PENDING'], action: 'review.rejected' },
  UNPUBLISHED: { from: ['APPROVED'], action: 'review.unpublished' },
});

export async function moderateReview(id, targetStatus, { actorId, reason = null, ipAddress = null } = {}) {
  const transition = REVIEW_TRANSITIONS[targetStatus];
  if (!transition) {
    return { ok: false, code: 'invalid_status' };
  }

  const review = await prisma.review.findUnique({ where: { id } });
  if (!review) {
    return { ok: false, code: 'not_found' };
  }
  if (!transition.from.includes(review.status)) {
    return { ok: false, code: 'invalid_transition', currentStatus: review.status };
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.review.update({
      where: { id },
      data:
        targetStatus === 'APPROVED'
          ? {
              status: 'APPROVED',
              moderationReason: null,
              publishedAt: review.publishedAt ?? new Date(),
            }
          : {
              status: targetStatus,
              moderationReason: reason?.trim() ? reason.trim().slice(0, 2000) : null,
            },
    });

    await recordAudit(
      {
        actorId,
        action: transition.action,
        entityType: 'Review',
        entityId: id,
        metadata: {
          previousStatus: review.status,
          nextStatus: targetStatus,
          reason: reason?.trim() || null,
        },
        ipAddress,
      },
      tx,
    );

    return result;
  });

  return { ok: true, review: updated };
}

export { isUniqueViolation };
export default {
  listAdminServices,
  getServiceById,
  createService,
  updateService,
  setServiceArchived,
  listAdminArticles,
  getArticleById,
  createArticle,
  updateArticle,
  deleteArticle,
  listAdminReviews,
  moderateReview,
};
