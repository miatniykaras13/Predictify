import type { EventStatus } from './api';

export const eventStatusLabels: Record<EventStatus, string> = {
  open: 'Приём прогнозов',
  awaiting_result: 'Ожидает результата',
  calculating: 'Подводим итоги',
  completed: 'Завершено',
  cancelled: 'Отменено',
};

export function formatEventDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

export function describeEventError(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 404
  ) {
    return 'Событие не найдено или ещё не опубликовано.';
  }
  return 'Не удалось загрузить событие. Повторите попытку.';
}

export function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
