import prisma from '../config/database.js';
import {
  countUnassignedRequests,
  listRecentClientRequests,
  listRecentConsultantRequests,
  listUnassignedRequests,
} from '../services/requestQueryService.js';
import {
  listClientPaymentConsultations,
  listRecentClientConsultations,
  listRecentConsultantConsultations,
} from '../services/consultationQueryService.js';

export async function clientDashboard(req, res) {
  const [
    requestsCount,
    consultationsCount,
    recentRequests,
    recentConsultations,
    paymentConsultations,
  ] = await Promise.all([
    prisma.request.count({ where: { clientId: req.user.id } }),
    prisma.consultation.count({ where: { clientId: req.user.id } }),
    listRecentClientRequests({ clientId: req.user.id, take: 5 }),
    listRecentClientConsultations({ clientId: req.user.id, take: 5 }),
    listClientPaymentConsultations({ clientId: req.user.id, take: 5 }),
  ]);

  res.render('client/dashboard', {
    title: 'Личный кабинет',
    requestsCount,
    consultationsCount,
    recentRequests,
    recentConsultations,
    paymentConsultations,
  });
}

export async function consultantDashboard(req, res) {
  const [
    assignedCount,
    upcomingCount,
    queueCount,
    recentAssigned,
    queuePreview,
    recentConsultations,
  ] = await Promise.all([
    prisma.request.count({
      where: { consultantId: req.user.id, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
    }),
    prisma.consultation.count({
      where: { consultantId: req.user.id, status: 'SCHEDULED', startAt: { gte: new Date() } },
    }),
    countUnassignedRequests(),
    listRecentConsultantRequests({ consultantId: req.user.id, take: 5 }),
    listUnassignedRequests({ page: 1, pageSize: 5 }),
    listRecentConsultantConsultations({ consultantId: req.user.id, take: 5 }),
  ]);

  res.render('consultant/dashboard', {
    title: 'Панель консультанта',
    assignedCount,
    upcomingCount,
    queueCount,
    recentAssigned,
    queuePreview: queuePreview.items,
    recentConsultations,
  });
}

export async function adminDashboard(req, res) {
  const [usersCount, activeConsultants, pendingRequests, scheduledConsultations] =
    await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'CONSULTANT', status: 'ACTIVE' } }),
      prisma.request.count({ where: { status: 'NEW' } }),
      prisma.consultation.count({ where: { status: 'SCHEDULED' } }),
    ]);

  res.render('admin/dashboard', {
    title: 'Административная панель',
    usersCount,
    activeConsultants,
    pendingRequests,
    scheduledConsultations,
  });
}
