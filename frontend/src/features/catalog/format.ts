import type { EventStatus } from './api';

export const statusLabels: Record<EventStatus, string> = {
  draft: 'Черновик',
  open: 'Приём прогнозов открыт',
  awaiting_result: 'Ожидание результата',
  calculating: 'Подсчёт результата',
  completed: 'Завершено',
  cancelled: 'Отменено',
};

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
});

export function formatDateTime(value: string | null): string {
  return value ? dateFormat.format(new Date(value)) : '—';
}

export function timeZoneLabel(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
