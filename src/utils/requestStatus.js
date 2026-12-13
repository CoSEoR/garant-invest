export const REQUEST_STATUS_LABELS = Object.freeze({
  NEW: 'Новая',
  ASSIGNED: 'Назначена консультанту',
  IN_PROGRESS: 'В работе',
  CLOSED: 'Закрыта',
  CANCELLED: 'Отменена',
});

export const REQUEST_STATUS_TONES = Object.freeze({
  NEW: 'bg-sky-50 text-sky-800 border-sky-200',
  ASSIGNED: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  IN_PROGRESS: 'bg-amber-50 text-amber-800 border-amber-200',
  CLOSED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CANCELLED: 'bg-rose-50 text-rose-800 border-rose-200',
});

/**
 * Разрешённые переходы статусов заявки (§2.2 ТЗ).
 * NEW → ASSIGNED выполняется системой при создании/назначении
 * или консультантом при взятии из очереди.
 */
export const REQUEST_STATUS_TRANSITIONS = Object.freeze({
  NEW: Object.freeze(['ASSIGNED', 'CANCELLED']),
  ASSIGNED: Object.freeze(['IN_PROGRESS', 'CANCELLED']),
  IN_PROGRESS: Object.freeze(['CLOSED', 'CANCELLED']),
  CLOSED: Object.freeze([]),
  CANCELLED: Object.freeze([]),
});

export const ACTIVE_REQUEST_STATUSES = Object.freeze(['NEW', 'ASSIGNED', 'IN_PROGRESS']);
export const TERMINAL_REQUEST_STATUSES = Object.freeze(['CLOSED', 'CANCELLED']);

export function requestStatusLabel(status) {
  return REQUEST_STATUS_LABELS[status] ?? status;
}

export function canTransitionRequestStatus(from, to) {
  return (REQUEST_STATUS_TRANSITIONS[from] ?? []).includes(to);
}

export function isTerminalRequestStatus(status) {
  return TERMINAL_REQUEST_STATUSES.includes(status);
}

export default {
  REQUEST_STATUS_LABELS,
  REQUEST_STATUS_TONES,
  REQUEST_STATUS_TRANSITIONS,
  ACTIVE_REQUEST_STATUSES,
  TERMINAL_REQUEST_STATUSES,
  requestStatusLabel,
  canTransitionRequestStatus,
  isTerminalRequestStatus,
};
