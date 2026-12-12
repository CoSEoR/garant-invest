import app from './app.js';
import config from './config/env.js';
import prisma from './config/database.js';
import { logger } from './config/logger.js';
import { sessionPool } from './config/session.js';
import { startJobs, stopJobs } from './jobs/index.js';

const server = app.listen(config.port, () => {
  logger.info(
    { port: config.port, env: config.nodeEnv, url: config.appUrl },
    'Приложение запущено',
  );
  startJobs();
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  logger.info({ signal }, 'Остановка приложения');

  stopJobs();

  server.close(async (error) => {
    if (error) {
      logger.error({ err: error }, 'Ошибка при остановке HTTP-сервера');
    }

    try {
      await prisma.$disconnect();
      await sessionPool.end();
    } catch (closeError) {
      logger.error({ err: closeError }, 'Ошибка при закрытии подключений к БД');
    }

    process.exit(error ? 1 : 0);
  });

  setTimeout(() => {
    logger.error('Принудительное завершение процесса');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'Необработанный reject промиса');
});

process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Необработанное исключение');
  shutdown('uncaughtException');
});
