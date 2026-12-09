export const publicEventStatuses = [
  'open',
  'awaiting_result',
  'calculating',
  'completed',
  'cancelled',
] as const;

export type PublicEventStatus = (typeof publicEventStatuses)[number];

export type EventStatus = 'draft' | PublicEventStatus;

export function isPublicEventStatus(value: string): value is PublicEventStatus {
  return (publicEventStatuses as readonly string[]).includes(value);
}

export function normalizeEventText(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

export function outcomeLabelKey(value: string): string {
  return normalizeEventText(value).toLowerCase();
}

export type EventOutcomeRecord = {
  id: string;
  label: string;
};

export type EventResultRecord = {
  outcomeId: string;
  reason: string;
  source: string;
  confirmedAt: Date;
};

/**
 * Internal event shape. Publication fields are nullable while the event is a
 * draft; API responses use EventSummary and EventDetails instead.
 */
export type EventRecord = {
  id: string;
  categoryId: string;
  authorId: string;
  status: EventStatus;
  question: string | null;
  clarification: string | null;
  predictionsCloseAt: Date | null;
  expectedResultAt: Date | null;
  resolutionCriteria: string | null;
  resolutionSource: string | null;
  imageUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  closedAt: Date | null;
  outcomes: EventOutcomeRecord[];
  result: EventResultRecord | null;
};

/** A published event with all publication fields guaranteed to be present. */
export type PublishedEventRecord = EventRecord & {
  status: PublicEventStatus;
  question: string;
  predictionsCloseAt: Date;
  expectedResultAt: Date;
  resolutionCriteria: string;
  resolutionSource: string;
  publishedAt: Date;
};

export function isPublishedEvent(
  event: EventRecord,
): event is PublishedEventRecord {
  return (
    event.status !== 'draft' &&
    event.publishedAt !== null &&
    event.question !== null &&
    event.predictionsCloseAt !== null &&
    event.expectedResultAt !== null &&
    event.resolutionCriteria !== null &&
    event.resolutionSource !== null
  );
}

export type EventCategory = {
  id: string;
  name: string;
};

export type EventSummary = {
  id: string;
  category: EventCategory;
  question: string;
  status: PublicEventStatus;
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
