import type { FastifyBaseLogger } from 'fastify';
import type { Prisma } from '../../generated/prisma/client.js';
import { requireCategoryAccess } from '../access.js';
import type { Actor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { computeOutcomeCoefficients } from '../forecasts/coefficients.js';
import { HttpError } from '../http/errors.js';

type LockedEvent = {
  author_id: number;
  category_id: number;
  status: string;
  closed_at: Date | null;
};

type ManualClosure = { actor: Actor; reason: string };

export async function closeEvent(
  db: Prisma.TransactionClient,
  eventId: number,
  manual: ManualClosure | null,
) {
  const [event] = await db.$queryRaw<LockedEvent[]>`
    SELECT author_id, category_id, status, closed_at
    FROM app.events WHERE id = ${eventId} FOR UPDATE
  `;
  if (
    !event ||
    (event.status === 'draft' &&
      manual &&
      manual.actor.role !== 'admin' &&
      (manual.actor.role !== 'moderator' ||
        manual.actor.userId !== event.author_id ||
        !manual.actor.categoryIds.includes(event.category_id)))
  ) {
    if (!manual) return;
    throw new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');
  }

  if (manual) requireCategoryAccess(manual.actor, event.category_id);
  if (event.status !== 'open') {
    if (!manual) return;
    throw new HttpError(
      409,
      'CONFLICT',
      'Приём прогнозов уже закрыт или недоступен.',
    );
  }

  // Read the database clock after acquiring the same lock as forecast writes.
  const [timing] = await db.$queryRaw<{ now: Date; expired: boolean | null }[]>`
    SELECT clock.now, closes_at <= clock.now AS expired
    FROM app.events CROSS JOIN (SELECT clock_timestamp() AS now) clock
    WHERE id = ${eventId}
  `;
  if (!timing) throw new Error('Missing clock reading for locked event');
  if (manual && timing.expired !== false)
    throw new HttpError(409, 'CONFLICT', 'Срок приёма прогнозов истёк.');
  if (!manual && !timing.expired) return;

  const outcomes = await db.outcome.findMany({
    where: { eventId },
    select: { id: true, _count: { select: { forecasts: true } } },
  });
  const coefficients = computeOutcomeCoefficients(
    outcomes.map(({ id, _count }) => ({ id, votes: _count.forecasts })),
  );
  await db.forecastResult.createMany({
    data: coefficients.map(({ id, votes, coefficientHundredths }) => ({
      eventId,
      outcomeId: id,
      voteCount: votes,
      appliedCoefficient: (coefficientHundredths / 100).toFixed(2),
    })),
  });

  const [closedEvent] = await db.$queryRaw<{ closed_at: Date }[]>`
    UPDATE app.events
    SET status = 'awaiting_result',
        closed_at = CASE WHEN ${manual === null} THEN closes_at ELSE ${timing.now} END,
        updated_at = clock_timestamp()
    WHERE id = ${eventId}
    RETURNING closed_at
  `;
  if (!closedEvent) throw new Error('Missing closure time for locked event');

  await db.auditLog.create({
    data: {
      actorUserId: manual?.actor.userId ?? null,
      action: manual ? 'event.closed' : 'event.auto_closed',
      targetType: 'event',
      targetId: eventId,
      categoryId: event.category_id,
      reason: manual?.reason ?? 'Истёк срок приёма прогнозов.',
      before: {
        status: event.status,
        closedAt: event.closed_at?.toISOString() ?? null,
      },
      after: {
        status: 'awaiting_result',
        closedAt: closedEvent.closed_at.toISOString(),
      },
    },
  });
}

export async function closeExpiredEvents(
  log: Pick<FastifyBaseLogger, 'error'>,
) {
  const batchSize = 100;
  let afterId = 0;
  for (;;) {
    const due = await prisma.$queryRaw<{ id: number }[]>`
      SELECT id FROM app.events
      WHERE status = 'open' AND closes_at <= statement_timestamp() AND id > ${afterId}
      ORDER BY id
      LIMIT ${batchSize}
    `;
    for (const { id } of due) {
      afterId = id;
      try {
        await prisma.$transaction((db) => closeEvent(db, id, null));
      } catch (error) {
        log.error(
          { err: error, eventId: id },
          'Automatic event closing failed',
        );
      }
    }
    if (due.length < batchSize) return;
  }
}
