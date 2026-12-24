import { Prisma } from '../../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import { latestRevision, toPublicResult } from '../../events/result.js';
import { computeOutcomeCoefficients } from '../../forecasts/coefficients.js';
import { activeAwards } from '../results/awards.js';
import type { HistoryQuery } from './schemas.js';

type Status = NonNullable<HistoryQuery['status']>;

const filters: Record<Status, Prisma.ForecastWhereInput> = {
  active: { event: { status: 'open' } },
  pending: { event: { status: { in: ['awaiting_result', 'calculating'] } } },
  correct: { awards: { some: { ...activeAwards, points: { gt: 0 } } } },
  incorrect: { awards: { some: { ...activeAwards, points: 0 } } },
  cancelled: { event: { status: 'cancelled' } },
};

const include = {
  outcome: { select: { id: true, name: true } },
  awards: { where: activeAwards, select: { points: true } },
  event: {
    select: {
      question: true,
      status: true,
      resultRevisions: latestRevision,
      outcomes: {
        select: {
          id: true,
          forecastResult: { select: { appliedCoefficient: true } },
          _count: { select: { forecasts: true } },
        },
      },
    },
  },
} satisfies Prisma.ForecastInclude;

type Row = Prisma.ForecastGetPayload<{ include: typeof include }>;

// Снимок есть после закрытия; до него (и при отмене из open) считаем по голосам.
function coefficient({ event, outcomeId }: Row) {
  const snapshot = event.outcomes.find(
    ({ id }) => id === outcomeId,
  )?.forecastResult;
  if (snapshot) return snapshot.appliedCoefficient.toNumber();
  const current = computeOutcomeCoefficients(
    event.outcomes.map(({ id, _count }) => ({ id, votes: _count.forecasts })),
  ).find(({ id }) => id === outcomeId);
  if (!current) throw new Error('Forecast outcome is missing');
  return current.coefficientHundredths / 100;
}

function historyStatus(eventStatus: string, points: number | null): Status {
  if (eventStatus === 'open') return 'active';
  if (eventStatus === 'cancelled') return 'cancelled';
  if (eventStatus !== 'completed') return 'pending';
  if (points === null) throw new Error('Completed forecast has no award');
  return points > 0 ? 'correct' : 'incorrect';
}

function toItem(row: Row) {
  const points = row.awards[0]?.points ?? null;
  return {
    forecastId: row.id,
    updatedAt: row.updatedAt.toISOString(),
    eventId: row.eventId,
    question: row.event.question,
    eventStatus: row.event.status,
    status: historyStatus(row.event.status, points),
    outcome: row.outcome,
    appliedCoefficient: coefficient(row),
    result: toPublicResult(row.event.resultRevisions[0]),
    pointsAwarded: points,
  };
}

export async function listHistory(
  userId: number,
  { status, limit, offset }: HistoryQuery,
) {
  const where = { userId, ...(status && filters[status]) };
  const [total, rows] = await prisma.$transaction(
    [
      prisma.forecast.count({ where }),
      prisma.forecast.findMany({
        where,
        include,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: offset,
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  return { items: rows.map(toItem), total };
}
