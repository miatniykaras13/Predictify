import { apiRequest } from '../../shared/api/apiRequest';

export const eventStatuses = [
  'open',
  'awaiting_result',
  'calculating',
  'completed',
  'cancelled',
] as const;

export type EventStatus = (typeof eventStatuses)[number];

export type EventCategory = {
  id: string;
  name: string;
};

export type EventSummary = {
  id: string;
  category: EventCategory;
  question: string;
  status: EventStatus;
  publishedAt: string;
  predictionsCloseAt: string;
  expectedResultAt: string;
  acceptingPredictions: boolean;
  imageUrl: string | null;
};

export type EventOutcome = {
  id: string;
  label: string;
  odds: number | null;
};

export type EventResult = {
  outcomeId: string;
  reason: string;
  source: string;
  confirmedAt: string;
};

export type EventDetails = EventSummary & {
  clarification: string | null;
  resolutionCriteria: string;
  resolutionSource: string;
  closedAt: string | null;
  outcomes: EventOutcome[];
  result: EventResult | null;
};

export type PublicCategory = {
  id: string;
  name: string;
  description: string | null;
  archived: boolean;
};

export type EventFilters = {
  query?: string;
  categoryId?: string;
  status?: EventStatus | '';
  limit?: number;
  offset?: number;
};

export function isEventStatus(value: string): value is EventStatus {
  return (eventStatuses as readonly string[]).includes(value);
}

export function buildEventsQuery(filters: EventFilters): string {
  const params = new URLSearchParams();
  const query = filters.query?.trim();
  if (query) params.set('query', query);
  if (filters.categoryId) params.set('categoryId', filters.categoryId);
  if (filters.status && isEventStatus(filters.status)) {
    params.set('status', filters.status);
  }
  if (filters.limit !== undefined) params.set('limit', String(filters.limit));
  if (filters.offset !== undefined)
    params.set('offset', String(filters.offset));
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

export function listEvents(filters: EventFilters = {}) {
  return apiRequest<{ items: EventSummary[] }>(
    `/events${buildEventsQuery(filters)}`,
  );
}

export function getEvent(eventId: string) {
  return apiRequest<EventDetails>(`/events/${encodeURIComponent(eventId)}`);
}

export function listPublicCategories() {
  return apiRequest<{ items: PublicCategory[] }>('/categories');
}
