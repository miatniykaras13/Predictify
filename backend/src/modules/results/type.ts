import type { Prisma } from '../../../generated/prisma/client.js';

export type Db = Prisma.TransactionClient;

/** Строка события, прочитанная под блокировкой FOR UPDATE. */
export interface LockedEvent {
  id: number;
  authorId: number;
  categoryId: number;
  status: string;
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
