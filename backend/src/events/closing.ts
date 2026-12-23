import type { Prisma } from '../../generated/prisma/client.js';
import type { Actor } from '../auth/sessions.js';
import { requireCategoryAccess } from '../access.js';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../http/errors.js';

type LockedEvent = {
  id: number;
  category_id: number;
  status: string;
  closes_at: Date | null;
  closed_at: Date | null;
  server_now: Date;
};

type OutcomeRow = { id: number; name: string; forecast_count: number };

function coefficientHundredths(total: number, count: number, outcomes: number) {
  if (total === 0) return Math.min(outcomes, 10) * 100;
  if (count === 0) return 1000;
  return Math.min(1000, Math.floor((total * 100) / count + 0.5));
}

async function closeOne(
  eventId: number,
  actor: Actor | null,
  reason: string,
  automatic: boolean,
) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<LockedEvent[]>`
      SELECT id, category_id, status, closes_at, closed_at,
             clock_timestamp() AS server_now
      FROM app.events
      WHERE id = ${eventId}
      FOR UPDATE
    `;
    const event = rows[0];
    if (!event)
      throw new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');

    if (actor) requireCategoryAccess(actor, event.category_id);
    if (event.status !== 'open')
      throw new HttpError(
        409,
        'CONFLICT',
        'Приём прогнозов уже закрыт или событие недоступно для закрытия.',
      );
    if (automatic && (!event.closes_at || event.closes_at > event.server_now))
      return false;

    const outcomes = await tx.outcome.findMany({
      where: { eventId },
      orderBy: { position: 'asc' },
      select: { id: true, name: true },
    });
    const forecastTable = await tx.$queryRaw<{ exists: boolean }[]>`
      SELECT to_regclass('app.forecasts') IS NOT NULL AS "exists"
    `;
    let rowsByOutcome: OutcomeRow[] = outcomes.map((outcome) => ({
      ...outcome,
      forecast_count: 0,
    }));
    if (forecastTable[0]?.exists) {
      rowsByOutcome = await tx.$queryRaw<OutcomeRow[]>`
        SELECT o.id, o.name, COUNT(f.id)::int AS forecast_count
        FROM app.outcomes o
        LEFT JOIN app.forecasts f
          ON f.event_id = o.event_id AND f.outcome_id = o.id
        WHERE o.event_id = ${eventId}
        GROUP BY o.id, o.name, o.position
        ORDER BY o.position
      `;
    }
    const total = rowsByOutcome.reduce(
      (sum, outcome) => sum + outcome.forecast_count,
      0,
    );
    const snapshot = {
      capturedAt: event.server_now.toISOString(),
      totalForecasts: total,
      outcomes: rowsByOutcome.map((outcome) => ({
        outcomeId: outcome.id,
        name: outcome.name,
        forecastCount: outcome.forecast_count,
        coefficientHundredths: coefficientHundredths(
          total,
          outcome.forecast_count,
          rowsByOutcome.length,
        ),
      })),
    } satisfies Prisma.InputJsonObject;

    await tx.event.update({
      where: { id: eventId },
      data: {
        status: 'calculating',
        closedAt: event.server_now,
        closureSnapshot: snapshot,
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: actor?.userId ?? null,
        action: automatic ? 'event.auto_closed' : 'event.closed',
        targetType: 'event',
        targetId: eventId,
        categoryId: event.category_id,
        reason,
        before: {
          status: event.status,
          closedAt: event.closed_at?.toISOString() ?? null,
        },
        after: {
          status: 'calculating',
          closedAt: event.server_now.toISOString(),
          closureSnapshot: snapshot,
        },
      },
    });
    return true;
  });
}

export async function closeEvent(eventId: number, actor: Actor, reason: string) {
  const normalizedReason = reason.trim();
  if (!normalizedReason || normalizedReason.length > 1000)
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Укажите причину закрытия (не более 1000 символов).',
    );
  await closeOne(eventId, actor, normalizedReason, false);
  return { eventId, status: 'calculating' as const };
}

export async function closeExpiredEvents() {
  const due = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM app.events
    WHERE status = 'open' AND closes_at IS NOT NULL
      AND closes_at <= clock_timestamp()
    ORDER BY closes_at, id
    LIMIT 100
  `;
  let closed = 0;
  for (const event of due) {
    try {
      if (await closeOne(event.id, null, 'Истёк срок приёма прогнозов.', true))
        closed += 1;
    } catch (error) {
      // A concurrent manual/automatic close may have won the row lock.
      if (!(error instanceof HttpError) || error.statusCode !== 409) throw error;
    }
  }
  return closed;
}
