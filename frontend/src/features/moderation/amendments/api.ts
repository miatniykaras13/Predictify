import { session } from '../../auth/session';
import type { EventDetails } from '../../events/api';

export type AmendmentPayload = {
  question?: string;
  clarification?: string | null;
  expectedResultAt?: string;
  reason: string;
};

function eventPath(eventId: string): string {
  return `/moderation/events/${encodeURIComponent(eventId)}`;
}

export function amendEvent(eventId: string, payload: AmendmentPayload) {
  return session.request<EventDetails>(`${eventPath(eventId)}/clarifications`, {
    method: 'POST',
    json: payload,
  });
}

export function setEventImage(
  eventId: string,
  imageUrl: string,
  reason: string,
) {
  return session.request<{ imageUrl: string }>(`${eventPath(eventId)}/image`, {
    method: 'PUT',
    json: { imageUrl, reason },
  });
}

export function removeEventImage(eventId: string, reason: string) {
  return session.request<{ imageUrl: null }>(
    `${eventPath(eventId)}/image/remove`,
    { method: 'POST', json: { reason } },
  );
}
