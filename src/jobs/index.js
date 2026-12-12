import { startEmailQueueJob, stopEmailQueueJob } from './emailQueueJob.js';

let started = false;

/**
 * Запускает все фоновые задачи приложения. На начальном этапе приложение
 * работает в одном экземпляре; при горизонтальном масштабировании cron
 * выносится во внешний планировщик.
 */
export function startJobs() {
  if (started) {
    return;
  }
  started = true;
  startEmailQueueJob();
}

export function stopJobs() {
  if (!started) {
    return;
  }
  started = false;
  stopEmailQueueJob();
}

export default { startJobs, stopJobs };
