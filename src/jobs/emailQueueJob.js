import cron from 'node-cron';
import { logger } from '../config/logger.js';
import { processEmailQueue } from '../services/emailOutboxService.js';

let task = null;
let running = false;

/**
 * Один запуск обработки очереди. Вынесен отдельно, чтобы его можно было
 * вызывать из тестов и вручную, не поднимая cron.
 */
export async function runEmailQueueJob() {
  if (running) {
    logger.debug('Предыдущий запуск email-очереди ещё не завершён, пропуск');
    return null;
  }

  running = true;
  try {
    const result = await processEmailQueue();
    if (result.claimed > 0) {
      logger.info({ ...result }, 'Запуск email-очереди завершён');
    }
    return result;
  } catch (error) {
    logger.error({ err: error }, 'Ошибка запуска email-очереди');
    return null;
  } finally {
    running = false;
  }
}

export function startEmailQueueJob() {
  if (task) {
    return task;
  }

  task = cron.schedule('* * * * *', runEmailQueueJob, {
    name: 'email-outbox',
    noOverlap: true,
  });

  logger.info('Планировщик email-очереди запущен (каждую минуту)');
  // Не ждём минуту после старта: сразу подхватываем накопившиеся письма.
  void runEmailQueueJob();

  return task;
}

export function stopEmailQueueJob() {
  if (task) {
    task.destroy();
    task = null;
    logger.info('Планировщик email-очереди остановлен');
  }
}

export default { startEmailQueueJob, stopEmailQueueJob, runEmailQueueJob };
