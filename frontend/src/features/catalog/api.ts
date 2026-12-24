import { ApiError, apiRequest } from '../../shared/api/apiRequest';
import { session } from '../auth/session';

export type CategoryRef = { id: number; name: string };
export type EventStatus =
  | 'draft'
  | 'open'
  | 'awaiting_result'
  | 'calculating'
  | 'completed'
  | 'cancelled';

export type EventSummary = {
  id: number;
  question: string | null;
  category: CategoryRef;
  status: EventStatus;
  imageUrl: string | null;
  updatedAt: string;
  publishedAt: string | null;
  closesAt: string | null;
  closedAt: string | null;
  expectedResultAt: string | null;
};

export type EventDetails = EventSummary & {
  description: string | null;
  criteria: string | null;
  verificationSource: string | null;
  clarification: string | null;
  outcomes: { id: number; name: string; position: number }[];
  closureSnapshot: {
    outcomes: {
      outcomeId: number;
      forecastCount: number;
      coefficient: number;
    }[];
  } | null;
  result: {
    revision: number;
    outcomeId: number | null;
    explanation: string | null;
    source: string | null;
    confirmedAt: string | null;
    reason: string | null;
    cancelledAt: string | null;
  } | null;
};

const resultRoutes = {
  confirm: { path: '/result', method: 'POST' },
  correct: { path: '/result/correct', method: 'POST' },
  edit: { path: '/result', method: 'PATCH' },
  cancel: { path: '/cancel', method: 'POST' },
} as const;

export type ResultAction = keyof typeof resultRoutes;

export function updateResult(
  event: EventDetails,
  action: ResultAction,
  fields: {
    outcomeId?: number;
    explanation?: string;
    source?: string;
    reason?: string;
  },
) {
  const { path, method } = resultRoutes[action];
  return session.request<EventDetails>(`/events/${event.id}${path}`, {
    method,
    json: {
      expectedStatus: event.status,
      expectedRevision: event.result?.revision ?? 0,
      ...fields,
    },
  });
}

export type EventList = { items: EventSummary[]; total: number };
export type EventQuery = {
  search?: string;
  categoryId?: number;
  status?: string;
  limit?: number;
  offset?: number;
};

export function getEvents(
  query: EventQuery = {},
  signal?: AbortSignal,
): Promise<EventList> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const suffix = params.size > 0 ? `?${params}` : '';
  return apiRequest<EventList>(`/events${suffix}`, { signal });
}

export const getEvent = (eventId: string | number, signal?: AbortSignal) =>
  apiRequest<EventDetails>(`/events/${eventId}`, { signal, cache: 'no-store' });

export const closeEvent = (eventId: number, reason: string) =>
  session.request<{ eventId: number; status: 'awaiting_result' }>(
    `/events/${eventId}/close`,
    { method: 'POST', json: { reason } },
  );

export function describeCatalogError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 400) return 'Проверьте параметры фильтра.';
    if (error.status === 403) return 'Недостаточно полномочий.';
    if (error.status === 404) return 'Событие не найдено.';
  }
  return 'Не удалось загрузить данные. Повторите попытку.';
}
