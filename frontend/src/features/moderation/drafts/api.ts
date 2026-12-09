import { session } from '../../auth/session';
import type { EventDetails } from '../../events/api';

export type DraftOutcome = {
  id: string;
  label: string;
};

export type Draft = {
  id: string;
  categoryId: string;
  authorId: string;
  status: 'draft';
  question: string | null;
  clarification: string | null;
  predictionsCloseAt: string | null;
  expectedResultAt: string | null;
  resolutionCriteria: string | null;
  resolutionSource: string | null;
  outcomes: DraftOutcome[];
  imageUrl: string | null;
  updatedAt: string;
};

export type DraftInput = {
  categoryId?: string;
  question?: string | null;
  clarification?: string | null;
  predictionsCloseAt?: string | null;
  expectedResultAt?: string | null;
  resolutionCriteria?: string | null;
  resolutionSource?: string | null;
  imageUrl?: string | null;
  outcomes?: { label: string }[];
};

export type HistoryEntry = {
  action: string;
  actorId: string | null;
  occurredAt: string;
  reason: string | null;
  beforeValues: unknown;
  afterValues: unknown;
};

function draftPath(draftId: string): string {
  return `/moderation/drafts/${encodeURIComponent(draftId)}`;
}

export function listDrafts() {
  return session.request<{ items: Draft[] }>('/moderation/drafts');
}

export function getDraft(draftId: string) {
  return session.request<Draft>(draftPath(draftId));
}

export function createDraft(input: DraftInput & { categoryId: string }) {
  return session.request<Draft>('/moderation/drafts', {
    method: 'POST',
    json: input,
  });
}

export function updateDraft(draftId: string, input: DraftInput) {
  return session.request<Draft>(draftPath(draftId), {
    method: 'PATCH',
    json: input,
  });
}

export function deleteDraft(draftId: string) {
  return session.request<void>(draftPath(draftId), { method: 'DELETE' });
}

export function publishDraft(draftId: string) {
  return session.request<EventDetails>(`${draftPath(draftId)}/publish`, {
    method: 'POST',
  });
}

export function getHistory(eventId: string) {
  return session.request<{ items: HistoryEntry[] }>(
    `/moderation/events/${encodeURIComponent(eventId)}/history`,
  );
}
