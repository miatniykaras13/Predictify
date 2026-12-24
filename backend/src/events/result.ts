import type { Prisma } from '../../generated/prisma/client.js';
import type { PublicResult } from '../modules/results/type.js';

export const latestRevision = {
  orderBy: { revision: 'desc' },
  take: 1,
  include: {
    version: {
      select: {
        outcomeId: true,
        revisions: {
          orderBy: { revision: 'asc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    },
  },
} satisfies Prisma.Event$resultRevisionsArgs;

type Revision = Prisma.ResultRevisionGetPayload<typeof latestRevision>;

export function toPublicResult(latest?: Revision): PublicResult | null {
  if (!latest) return null;
  return {
    revision: latest.revision,
    outcomeId: latest.version?.outcomeId ?? null,
    explanation: latest.explanation,
    source: latest.source,
    confirmedAt: latest.version?.revisions[0]?.createdAt.toISOString() ?? null,
    reason: latest.reason,
    cancelledAt:
      latest.kind === 'cancel' ? latest.createdAt.toISOString() : null,
  };
}
