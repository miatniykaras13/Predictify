import type { Prisma } from '../../../generated/prisma/client.js';

export type Db = Prisma.TransactionClient;

export const EVENT_STATUSES = [
  'draft',
  'open',
  'awaiting_result',
  'calculating',
  'completed',
  'cancelled',
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export type UserRole = 'user' | 'moderator' | 'admin';

/** Строка события, прочитанная под блокировкой FOR UPDATE. */
export interface LockedEvent {
  id: number;
  categoryId: number;
  status: EventStatus;
  closesAt: Date | null;
  closedAt: Date | null;
  currentVersionId: number | null;
}

/** Публичное поле result карточки события (docs/results.md). */
export interface PublicResult {
  revision: number;
  outcomeId: number | null;
  explanation: string | null;
  source: string | null;
  confirmedAt: string | null;
  reason: string | null;
  cancelledAt: string | null;
}

export interface EventResultView {
  id: number;
  status: EventStatus;
  result: PublicResult | null;
}

export interface ExpectedState {
  expectedStatus: EventStatus;
  expectedRevision: number;
}
