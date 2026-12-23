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
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZoneName: 'short',
});

export function formatDateTime(value: string | null): string {
  return value ? dateFormat.format(new Date(value)) : '—';
}

export function timeZoneLabel(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
