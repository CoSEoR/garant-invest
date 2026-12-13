import prisma from '../config/database.js';
import { getDocumentVersions } from './settingsService.js';
import { buildPagination, DEFAULT_PAGE_SIZE } from '../utils/pagination.js';

export async function listPublicServices(client = prisma) {
  return client.service.findMany({
    where: { isArchived: false },
    orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
  });
}

export async function getPublicServiceBySlug(slug, client = prisma) {
  if (typeof slug !== 'string' || slug.length === 0 || slug.length > 160) {
    return null;
  }

  return client.service.findFirst({
    where: { slug, isArchived: false },
  });
}

export async function listPublishedArticles({ page = 1, pageSize = DEFAULT_PAGE_SIZE } = {}, client = prisma) {
  const [total, items] = await Promise.all([
    client.article.count({ where: { isPublished: true } }),
    client.article.findMany({
      where: { isPublished: true },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    items,
    pagination: buildPagination({ page, pageSize, total }),
  };
}

export async function getPublishedArticleBySlug(slug, client = prisma) {
  if (typeof slug !== 'string' || slug.length === 0 || slug.length > 160) {
    return null;
  }

  return client.article.findFirst({
    where: { slug, isPublished: true },
  });
}

export async function listApprovedReviews({ page = 1, pageSize = DEFAULT_PAGE_SIZE } = {}, client = prisma) {
  const where = { status: 'APPROVED' };

  const [total, items] = await Promise.all([
    client.review.count({ where }),
    client.review.findMany({
      where,
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        clientName: true,
        consultantName: true,
        serviceTitle: true,
        rating: true,
        comment: true,
        publishedAt: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    items,
    pagination: buildPagination({ page, pageSize, total }),
  };
}

export async function getPublicDocumentsMeta(client = prisma) {
  const versions = await getDocumentVersions(client);
  return {
    privacyPolicyVersion: versions.privacyPolicy,
    userAgreementVersion: versions.userAgreement,
  };
}

export default {
  listPublicServices,
  getPublicServiceBySlug,
  listPublishedArticles,
  getPublishedArticleBySlug,
  listApprovedReviews,
  getPublicDocumentsMeta,
};
