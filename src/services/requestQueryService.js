import prisma from '../config/database.js';
import { buildPagination } from '../utils/pagination.js';
import { ACTIVE_REQUEST_STATUSES } from '../utils/requestStatus.js';

const consultantSummary = {
  select: {
    id: true,
    firstName: true,
    lastName: true,
    middleName: true,
    email: true,
  },
};

const requestListSelect = {
  id: true,
  number: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  assignedAt: true,
  closedAt: true,
  cancelledAt: true,
  firstName: true,
  lastName: true,
  middleName: true,
  service: { select: { id: true, title: true, slug: true } },
  consultant: consultantSummary,
};

function paginated(items, total, page, pageSize) {
  return { items, pagination: buildPagination({ page, pageSize, total }) };
}

/**
 * Очередь «Неназначенные» в сокращённом виде: без контактных данных клиента.
 * Возвращаются только номер, услуга, тема обращения и дата создания.
 */
export async function listUnassignedRequests({ page = 1, pageSize = 10 } = {}) {
  const where = { consultantId: null, status: 'NEW' };
  const [total, items] = await Promise.all([
    prisma.request.count({ where }),
    prisma.request.findMany({
      where,
      select: {
        id: true,
        number: true,
        status: true,
        createdAt: true,
        description: true,
        service: { select: { id: true, title: true, slug: true } },
      },
      orderBy: { createdAt: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return paginated(items, total, page, pageSize);
}

export async function countUnassignedRequests() {
  return prisma.request.count({ where: { consultantId: null, status: 'NEW' } });
}

export async function listClientRequests({ clientId, page = 1, pageSize = 10 }) {
  const where = { clientId };
  const [total, items] = await Promise.all([
    prisma.request.count({ where }),
    prisma.request.findMany({
      where,
      select: requestListSelect,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return paginated(items, total, page, pageSize);
}

export async function listRecentClientRequests({ clientId, take = 5 }) {
  return prisma.request.findMany({
    where: { clientId },
    select: requestListSelect,
    orderBy: { createdAt: 'desc' },
    take,
  });
}

export async function getClientRequest({ requestId, clientId }) {
  return prisma.request.findFirst({
    where: { id: requestId, clientId },
    include: {
      service: { select: { id: true, title: true, slug: true } },
      consultant: consultantSummary,
      consultations: {
        select: {
          id: true,
          type: true,
          status: true,
          startAt: true,
          endAt: true,
          durationMinutes: true,
          price: true,
          currency: true,
          format: true,
          placeName: true,
          serviceTitle: true,
        },
        orderBy: { startAt: 'asc' },
      },
    },
  });
}

export async function listConsultantRequests({
  consultantId,
  page = 1,
  pageSize = 10,
  activeOnly = false,
}) {
  const where = {
    consultantId,
    ...(activeOnly ? { status: { in: [...ACTIVE_REQUEST_STATUSES] } } : {}),
  };
  const [total, items] = await Promise.all([
    prisma.request.count({ where }),
    prisma.request.findMany({
      where,
      select: requestListSelect,
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return paginated(items, total, page, pageSize);
}

export async function listRecentConsultantRequests({ consultantId, take = 5 }) {
  return prisma.request.findMany({
    where: { consultantId, status: { in: [...ACTIVE_REQUEST_STATUSES] } },
    select: requestListSelect,
    orderBy: { updatedAt: 'desc' },
    take,
  });
}

export async function getConsultantRequest({ requestId, consultantId }) {
  return prisma.request.findFirst({
    where: { id: requestId, consultantId },
    include: {
      client: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          middleName: true,
          email: true,
          phone: true,
          timezone: true,
        },
      },
      service: { select: { id: true, title: true, slug: true } },
      consultations: {
        select: {
          id: true,
          type: true,
          status: true,
          startAt: true,
          endAt: true,
          durationMinutes: true,
          price: true,
          currency: true,
          format: true,
          placeName: true,
          serviceTitle: true,
        },
        orderBy: { startAt: 'asc' },
      },
      assignments: {
        include: {
          fromConsultant: consultantSummary,
          toConsultant: consultantSummary,
          changedBy: consultantSummary,
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
}

export async function listAdminRequests({ page = 1, pageSize = 20, status = null }) {
  const where = status ? { status } : {};
  const [total, items] = await Promise.all([
    prisma.request.count({ where }),
    prisma.request.findMany({
      where,
      select: requestListSelect,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return paginated(items, total, page, pageSize);
}

export async function getAdminRequest(requestId) {
  const [request, auditLogs] = await Promise.all([
    prisma.request.findUnique({
      where: { id: requestId },
      include: {
        client: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            middleName: true,
            email: true,
            phone: true,
            status: true,
            timezone: true,
          },
        },
        service: { select: { id: true, title: true, slug: true } },
        consultant: consultantSummary,
        consultations: {
          select: {
            id: true,
            type: true,
            status: true,
            startAt: true,
            endAt: true,
            durationMinutes: true,
            price: true,
            currency: true,
            format: true,
            placeName: true,
            serviceTitle: true,
          },
          orderBy: { startAt: 'asc' },
        },
        assignments: {
          include: {
            fromConsultant: consultantSummary,
            toConsultant: consultantSummary,
            changedBy: consultantSummary,
          },
          orderBy: { createdAt: 'desc' },
        },
        consents: true,
      },
    }),
    prisma.auditLog.findMany({
      where: { entityType: 'Request', entityId: requestId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        actor: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    }),
  ]);

  return { request, auditLogs };
}

export async function listAssignableConsultants() {
  return prisma.user.findMany({
    where: { role: 'CONSULTANT', status: 'ACTIVE' },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      middleName: true,
      email: true,
      isAvailable: true,
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
  });
}

export default {
  listUnassignedRequests,
  countUnassignedRequests,
  listClientRequests,
  listRecentClientRequests,
  getClientRequest,
  listConsultantRequests,
  listRecentConsultantRequests,
  getConsultantRequest,
  listAdminRequests,
  getAdminRequest,
  listAssignableConsultants,
};
