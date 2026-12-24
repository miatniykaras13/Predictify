import { requireCategoryAccess } from '../access.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Actor } from '../auth/sessions.js';
import { unauthenticated } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../http/errors.js';
import type { PublicResult } from '../modules/results/type.js';
import type { EventStatus } from './status.js';

export { EVENT_STATUSES, type EventStatus } from './status.js';

export type CatalogQuery = {
  search?: string;
  categoryId?: number;
  status?: EventStatus;
  scope?: 'managed';
  limit: number;
  offset: number;
};

const summary = {
  id: true,
  question: true,
  category: { select: { id: true, name: true } },
  status: true,
  imageKey: true,
  updatedAt: true,
  publishedAt: true,
  closesAt: true,
  closedAt: true,
  expectedResultAt: true,
} satisfies Prisma.EventSelect;

const outcomes = {
  orderBy: { position: 'asc' },
  select: { id: true, name: true, position: true },
} as const;
function withImage<T extends { id: number; imageKey: string | null }>(
  event: T,
  origin: string,
) {
  const { imageKey, ...fields } = event;
  return {
    ...fields,
    imageUrl: imageKey ? `${origin}/api/events/${event.id}/image` : null,
  };
}

export async function listEvents(
  actor: Actor | null,
  query: CatalogQuery,
  origin: string,
) {
  if (query.scope === 'managed') {
    if (!actor) throw unauthenticated();
    if (query.categoryId !== undefined)
      requireCategoryAccess(actor, query.categoryId);
    if (
      actor.role === 'user' ||
      (actor.role === 'moderator' && !actor.categoryIds.length)
    )
      throw new HttpError(403, 'FORBIDDEN', 'Недостаточно полномочий.');
  } else if (query.status === 'draft')
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Черновики доступны только в панели управления.',
    );
  const where: Prisma.EventWhereInput = {
    status: query.status ?? { not: 'draft' },
  };
  if (query.categoryId !== undefined) where.categoryId = query.categoryId;
  if (query.scope === 'managed' && actor?.role === 'moderator') {
    where.categoryId = query.categoryId ?? { in: actor.categoryIds };
    if (query.status === 'draft') where.authorId = actor.userId;
  }
  if (query.search)
    where.question = {
      contains: query.search.replace(/[\\%_]/g, '\\$&'),
      mode: 'insensitive',
    };
  const [total, rows] = await prisma.$transaction(
    [
      prisma.event.count({ where }),
      prisma.event.findMany({
        where,
        select: summary,
        take: query.limit,
        skip: query.offset,
        orderBy: [
          query.status === 'draft'
            ? { updatedAt: 'desc' }
            : { publishedAt: 'desc' },
          { id: 'desc' },
        ],
      }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  return { items: rows.map((row) => withImage(row, origin)), total };
}

export function visibleEvent(actor: Actor | null, id: number) {
  if (actor?.role === 'admin') return { id };
  const published = { status: { not: 'draft' } };
  if (actor?.role === 'moderator')
    return {
      id,
      OR: [
        published,
        { authorId: actor.userId, categoryId: { in: actor.categoryIds } },
      ],
    };
  return { id, ...published };
}

export function getEvent(actor: Actor | null, id: number, origin: string) {
  return prisma.$transaction((db) => readEvent(db, actor, id, origin), {
    isolationLevel: 'RepeatableRead',
  });
}

export async function readEvent(
  db: Prisma.TransactionClient,
  actor: Actor | null,
  id: number,
  origin: string,
) {
  const event = await db.event.findUnique({
    where: visibleEvent(actor, id),
    select: {
      ...summary,
      description: true,
      criteria: true,
      verificationSource: true,
      clarification: true,
      resultRevisions: {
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
      },
      outcomes: {
        ...outcomes,
        select: {
          ...outcomes.select,
          forecastResult: {
            select: { voteCount: true, appliedCoefficient: true },
          },
        },
      },
    },
  });
  if (!event) throw new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');
  const {
    outcomes: eventOutcomes,
    resultRevisions: [latest],
    ...details
  } = event;
  const result: PublicResult | null = latest
    ? {
        revision: latest.revision,
        outcomeId: latest.version?.outcomeId ?? null,
        explanation: latest.explanation,
        source: latest.source,
        confirmedAt:
          latest.version?.revisions[0]?.createdAt.toISOString() ?? null,
        reason: latest.reason,
        cancelledAt:
          latest.kind === 'cancel' ? latest.createdAt.toISOString() : null,
      }
    : null;
  const finalOutcomes = eventOutcomes.flatMap(({ id, forecastResult }) =>
    forecastResult && event.closedAt
      ? [
          {
            outcomeId: id,
            forecastCount: forecastResult.voteCount,
            coefficient: forecastResult.appliedCoefficient.toNumber(),
          },
        ]
      : [],
  );
  return {
    ...withImage(details, origin),
    outcomes: eventOutcomes.map(({ id, name, position }) => ({
      id,
      name,
      position,
    })),
    closureSnapshot: finalOutcomes.length ? { outcomes: finalOutcomes } : null,
    result,
  };
}
