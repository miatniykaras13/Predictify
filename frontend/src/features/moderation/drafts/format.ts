import { ApiError } from '../../../shared/api/apiRequest';

function detailsOf(error: ApiError): { error?: string; message?: string } {
  const details = error.details;
  if (typeof details !== 'object' || details === null) return {};
  return details as { error?: string; message?: string };
}

export function describeDraftError(error: unknown): string {
  if (error instanceof ApiError) {
    const details = detailsOf(error);
    if (error.status === 401) {
      return 'Войдите в аккаунт модератора или администратора.';
    }
    if (error.status === 403) {
      return 'Недостаточно прав. Черновики доступны модераторам и администраторам.';
    }
    if (error.status === 404) {
      return 'Черновик не найден или недоступен.';
    }
    if (details.error === 'CATEGORY_ARCHIVED') {
      return 'Нельзя использовать архивную категорию.';
    }
    if (details.error === 'CATEGORY_HAS_EVENTS') {
      return 'Категорию нельзя удалить, пока с ней связаны события.';
    }
    if (details.error === 'DRAFT_ALREADY_PUBLISHED') {
      return 'Событие уже опубликовано.';
    }
    if (details.error === 'DRAFT_NOT_READY' && details.message) {
      return details.message;
    }
    if (error.status === 400 && details.message) {
      return details.message;
    }
    if (error.status === 409) {
      return details.message ?? 'Конфликт состояния. Обновите данные.';
    }
    if (error.kind === 'network') {
      return error.message;
    }
  }
  return 'Не удалось сохранить изменения. Повторите попытку.';
}

export function toDateTimeInput(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  ].join('T');
}

export function fromDateTimeInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
