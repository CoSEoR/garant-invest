import prisma from '../config/database.js';
import { buildPagination } from '../utils/pagination.js';

const consultantSummary = {
  select: {
    id: true,
    firstName: true,
    lastName: true,
    middleName: true,
    email: true,
    phone: true,
    timezone: true,
  },
};

const clientSummary = {
  select: {
    id: true,
    firstName: true,
    lastName: true,
    middleName: true,
    email: true,
    phone: true,
    timezone: true,
  },
};

const consultationListSelect = {
  id: true,
  type: true,
  status: true,
  paymentStatus: true,
  startAt: true,
  endAt: true,
  durationMinutes: true,
  price: true,
  currency: true,
  format: true,
  placeName: true,
  locationDetails: true,
  serviceTitle: true,
  createdAt: true,
  consultant: consultantSummary,
  client: clientSummary,
  request: { select: { id: true, number: true, status: true } },
};

function viewWhere(view, now = new Date()) {
  switch (view) {
    case 'upcoming':
      return { status: 'SCHEDULED', startAt: { gte: now } };
    case 'completed':
      return { status: 'COMPLETED' };
    case 'cancelled':
      return { status: { in: ['CANCELLED_BY_CLIENT', 'CANCELLED_BY_CONSULTANT'] } };
    case 'no_show':
      return { status: 'NO_SHOW' };
    default:
      return {};
  }
}

function viewOrder(view) {
  return view === 'upcoming' ? { startAt: 'asc' } : { startAt: 'desc' };
}

async function paginatedList({ where, page, pageSize, orderBy }) {
  const [total, items] = await Promise.all([
    prisma.consultation.count({ where }),
    prisma.consultation.findMany({
      where,
      select: consultationListSelect,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    items,
    pagination: buildPagination({ page, pageSize, total }),
  };
}

export async function listConsultantConsultations({
  consultantId,
  view = 'upcoming',
  page = 1,
  pageSize = 10,
}) {
  return paginatedList({
    where: { consultantId, ...viewWhere(view) },
    page,
    pageSize,
    orderBy: viewOrder(view),
  });
}

export async function listClientConsultations({
  clientId,
  view = 'upcoming',
  page = 1,
  pageSize = 10,
}) {
  return paginatedList({
    where: { clientId, ...viewWhere(view) },
    page,
    pageSize,
    orderBy: viewOrder(view),
  });
}

export async function listRecentConsultantConsultations({ consultantId, take = 5 }) {
  return prisma.consultation.findMany({
    where: { consultantId, status: 'SCHEDULED', startAt: { gte: new Date() } },
    select: consultationListSelect,
    orderBy: { startAt: 'asc' },
    take,
  });
}

export async function listRecentClientConsultations({ clientId, take = 5 }) {
  return prisma.consultation.findMany({
    where: { clientId, status: 'SCHEDULED', startAt: { gte: new Date() } },
    select: consultationListSelect,
    orderBy: { startAt: 'asc' },
    take,
  });
}

export async function listRequestConsultations({ requestId }) {
  return prisma.consultation.findMany({
    where: { requestId },
    select: consultationListSelect,
    orderBy: { startAt: 'asc' },
  });
}

export async function getConsultantConsultation({ consultationId, consultantId }) {
  return prisma.consultation.findFirst({
    where: { id: consultationId, consultantId },
    include: {
      client: clientSummary,
      consultant: consultantSummary,
      place: true,
      service: true,
      request: {
        select: {
          id: true,
          number: true,
          status: true,
          consultantId: true,
          lastName: true,
          firstName: true,
          middleName: true,
          email: true,
          phone: true,
        },
      },
      notes: {
        include: {
          author: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
}

export async function getClientConsultation({ consultationId, clientId }) {
  return prisma.consultation.findFirst({
    where: { id: consultationId, clientId },
    include: {
      consultant: consultantSummary,
      place: true,
      service: true,
      cancelledBy: {
        select: {
          id: true,
          role: true,
          firstName: true,
          lastName: true,
          middleName: true,
        },
      },
      payment: {
        select: {
          id: true,
          status: true,
          amount: true,
          currency: true,
          paidAt: true,
          refundedAt: true,
          mode: true,
        },
      },
      request: {
        select: { id: true, number: true, status: true, description: true },
      },
    },
  });
}

/**
 * Платежи клиента для раздела «Оплаты» в личном кабинете. Показываются
 * консультации, по которым оплата требуется, ожидается, произведена или
 * возвращена.
 */
export async function listClientPaymentConsultations({ clientId, take = 10 }) {
  return prisma.consultation.findMany({
    where: {
      clientId,
      paymentStatus: { not: 'NOT_REQUIRED' },
    },
    select: {
      id: true,
      type: true,
      status: true,
      paymentStatus: true,
      serviceTitle: true,
      price: true,
      currency: true,
      startAt: true,
      payment: {
        select: {
          status: true,
          amount: true,
          paidAt: true,
          refundedAt: true,
        },
      },
    },
    orderBy: { startAt: 'desc' },
    take,
  });
}

export async function listActivePlaces() {
  return prisma.place.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export async function listAdminConsultations({ page = 1, pageSize = 20 } = {}) {
  return paginatedList({
    where: {},
    page,
    pageSize,
    orderBy: { startAt: 'desc' },
  });
}

export async function getAdminConsultation({ consultationId }) {
  return prisma.consultation.findUnique({
    where: { id: consultationId },
    include: {
      client: clientSummary,
      consultant: consultantSummary,
      place: true,
      service: true,
      request: {
        select: {
          id: true,
          number: true,
          status: true,
          description: true,
          lastName: true,
          firstName: true,
          middleName: true,
          email: true,
          phone: true,
        },
      },
      notes: {
        include: {
          author: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
}

export default {
  listConsultantConsultations,
  listClientConsultations,
  listRecentConsultantConsultations,
  listRecentClientConsultations,
  listRequestConsultations,
  getConsultantConsultation,
  getClientConsultation,
  listClientPaymentConsultations,
  listActivePlaces,
  listAdminConsultations,
  getAdminConsultation,
};
