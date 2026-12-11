import prisma from '../config/database.js';

export async function home(req, res) {
  res.render('public/home', {
    title: 'Консалтинг для бизнеса',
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

export default { home, health };
