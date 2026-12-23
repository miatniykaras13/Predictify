import { ApiError } from '../../shared/api/apiRequest';
import { session } from '../auth/session';
import type { EventDetails, EventList } from '../catalog/api';

export type DraftFields = {
  categoryId?: number;
  question?: string | null;
  description?: string | null;
  closesAt?: string | null;
  expectedResultAt?: string | null;
  criteria?: string | null;
  verificationSource?: string | null;
};

export type OutcomeRef = { id: number; name: string; position: number };

export type AuditEntry = {
  id: number;
  occurredAt: string;
  actorUserId: number | null;
  action: string;
  targetType: string;
  targetId: number;
  categoryId: number | null;
  reason: string | null;
  before: unknown;
  after: unknown;
};

export type PublishedTextFields = {
  question?: string | null;
  description?: string | null;
};

export function getManagedEvents(
  query: { status?: string; limit?: number } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ scope: 'managed' });
  if (query.status) params.set('status', query.status);
  if (query.limit) params.set('limit', String(query.limit));
  return session.request<EventList>(`/events?${params}`, { signal });
}

export const getManagedEvent = (eventId: string, signal?: AbortSignal) =>
  session.request<EventDetails>(`/events/${eventId}`, { signal });

export const createDraft = (json: DraftFields) =>
  session.request<EventDetails>('/events', { method: 'POST', json });

export const updateDraft = (eventId: number, json: DraftFields) =>
  session.request<EventDetails>(`/events/${eventId}`, {
    method: 'PATCH',
    json,
  });

export const deleteDraft = (eventId: number) =>
  session.request<void>(`/events/${eventId}`, { method: 'DELETE' });

export const publishEvent = (eventId: number) =>
  session.request<EventDetails>(`/events/${eventId}/publish`, {
    method: 'POST',
  });

export const updatePublishedText = (
  eventId: number,
  json: PublishedTextFields,
) =>
  session.request<EventDetails>(`/events/${eventId}/description`, {
    method: 'PATCH',
    json,
  });

export async function getEventHistory(
  eventId: number,
  signal?: AbortSignal,
): Promise<AuditEntry[]> {
  const items: AuditEntry[] = [];
  while (true) {
    const params = new URLSearchParams({
      targetType: 'event',
      targetId: String(eventId),
      limit: '100',
      offset: String(items.length),
    });
    const page = await session.request<{ items: AuditEntry[]; total: number }>(
      `/audit-logs?${params}`,
      { signal },
    );
    items.push(...page.items);
    if (!page.items.length || items.length >= page.total) return items;
  }
}

export const addOutcome = (eventId: number, name: string) =>
  session.request<OutcomeRef>(`/events/${eventId}/outcomes`, {
    method: 'POST',
    json: { name },
  });

export const patchOutcome = (
  outcomeId: number,
  json: { name?: string; position?: number },
) =>
  session.request<OutcomeRef>(`/outcomes/${outcomeId}`, {
    method: 'PATCH',
    json,
  });

export const deleteOutcome = (outcomeId: number) =>
  session.request<void>(`/outcomes/${outcomeId}`, { method: 'DELETE' });

export const uploadImage = (eventId: number, file: File) => {
  const body = new FormData();
  body.append('file', file);
  return session.request<{ imageUrl: string }>(`/events/${eventId}/image`, {
    method: 'PUT',
    body,
  });
};

export const deleteImage = (eventId: number) =>
  session.request<void>(`/events/${eventId}/image`, { method: 'DELETE' });

export function describeManageError(error: unknown): string {
  if (error instanceof ApiError) {
    const body =
      error.details && typeof error.details === 'object'
        ? (error.details as { error?: unknown; message?: unknown })
        : undefined;
    if (error.status === 401) return 'Войдите снова.';
    if (error.status === 403) return 'Недостаточно полномочий для действия.';
    if (error.status === 404) return 'Объект не найден или скрыт.';
    if (error.status === 503) return 'Хранилище изображений недоступно.';
    if (typeof body?.message === 'string') return body.message;
    if (body?.error === 'VALIDATION_ERROR')
      return 'Проверьте заполнение полей и сроки события.';
  }
  return 'Не удалось выполнить действие. Повторите попытку.';
}

export const managedStatuses = [
  { value: '', label: 'Все' },
  { value: 'draft', label: 'Черновики' },
  { value: 'open', label: 'Открытые' },
  { value: 'awaiting_result', label: 'Ожидание результата' },
  { value: 'calculating', label: 'Подсчёт' },
  { value: 'completed', label: 'Завершённые' },
  { value: 'cancelled', label: 'Отменённые' },
];
