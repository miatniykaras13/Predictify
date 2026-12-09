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

/** Internal event shape. API responses use EventSummary and EventDetails. */
export type EventRecord = {
  id: string;
  categoryId: string;
  authorId: string;
  status: EventStatus;
  question: string;
  clarification: string | null;
  predictionsCloseAt: Date;
  expectedResultAt: Date;
  resolutionCriteria: string;
  resolutionSource: string;
  imageUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  closedAt: Date | null;
  outcomes: EventOutcomeRecord[];
  result: EventResultRecord | null;
};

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
