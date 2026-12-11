import prisma from '../config/database.js';

export async function clientDashboard(req, res) {
  const [requestsCount, consultationsCount] = await Promise.all([
    prisma.request.count({ where: { clientId: req.user.id } }),
    prisma.consultation.count({ where: { clientId: req.user.id } }),
  ]);

  res.render('client/dashboard', {
    title: 'Личный кабинет',
    requestsCount,
    consultationsCount,
  });
}

export async function consultantDashboard(req, res) {
  const [assignedCount, upcomingCount] = await Promise.all([
    prisma.request.count({
      where: { consultantId: req.user.id, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
    }),
    prisma.consultation.count({
      where: { consultantId: req.user.id, status: 'SCHEDULED', startAt: { gte: new Date() } },
    }),
  ]);

  res.render('consultant/dashboard', {
    title: 'Панель консультанта',
    assignedCount,
    upcomingCount,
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
