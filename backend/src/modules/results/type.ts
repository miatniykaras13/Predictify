import type { Prisma } from '../../../generated/prisma/client.js';
import type { Actor } from '../../auth/sessions.js';
import type { EventStatus } from '../../events/status.js';

export type Db = Prisma.TransactionClient;

export type UserRole = Actor['role'];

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
