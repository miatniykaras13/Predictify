export const EVENT_STATUSES = [
  'draft',
  'open',
  'awaiting_result',
  'calculating',
  'completed',
  'cancelled',
] as const;

export type EventStatus = (typeof EVENT_STATUSES)[number];
