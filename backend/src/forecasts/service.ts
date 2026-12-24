import type { Prisma } from '../../generated/prisma/client.js';
import type { Actor } from '../auth/sessions.js';
import { visibleEvent } from '../events/catalog.js';
import { HttpError } from '../http/errors.js';
import { computeOutcomeCoefficients } from './coefficients.js';

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');
const closed = () =>
  new HttpError(409, 'CONFLICT', 'Приём прогнозов по этому событию завершён.');

type SavedForecast = {
  id: number;
  eventId: number;
  createdAt: Date;
  updatedAt: Date;
};

function forecastDto(
  forecast: SavedForecast,
  outcome: { id: number; name: string },
) {
  return {
    id: forecast.id,
    eventId: forecast.eventId,
    outcomeId: outcome.id,
    outcome,
    createdAt: forecast.createdAt.toISOString(),
    updatedAt: forecast.updatedAt.toISOString(),
  };
}

export function createForecastsService(db: Prisma.TransactionClient) {
  async function getQuotes(eventId: number) {
    const event = await db.event.findFirst({
      where: visibleEvent(null, eventId),
      select: {
        status: true,
        closesAt: true,
        outcomes: {
          select: { id: true, _count: { select: { forecasts: true } } },
        },
      },
    });
    if (!event) throw notFound();
    if (event.status !== 'open' || !event.closesAt) throw closed();
    return {
      closesAt: event.closesAt.toISOString(),
      outcomes: computeOutcomeCoefficients(
        event.outcomes.map(({ id, _count }) => ({
          id,
          votes: _count.forecasts,
        })),
      ).map(({ id, votes, coefficientHundredths, previewPoints }) => ({
        outcomeId: id,
        votes,
        coefficient: coefficientHundredths / 100,
        preliminaryReward: previewPoints,
      })),
    };
  }

  return {
    getQuotes,

    async save(actor: Actor, eventId: number, outcomeId: number) {
      const [event] = await db.$queryRaw<{ status: string }[]>`
        SELECT status FROM app.events WHERE id = ${eventId} FOR UPDATE
      `;
      if (!event) throw notFound();
      if (
        event.status === 'draft' &&
        !(await db.event.findFirst({
          where: visibleEvent(actor, eventId),
          select: { id: true },
        }))
      )
        throw notFound();
      if (event.status !== 'open') throw closed();

      const outcome = await db.outcome.findFirst({
        where: { id: outcomeId, eventId },
        select: { id: true, name: true },
      });
      if (!outcome)
        throw new HttpError(
          404,
          'NOT_FOUND',
          'Исход не найден в указанном событии.',
        );

      // The event lock is already held when PostgreSQL evaluates the deadline.
      const [savedForecast] = await db.$queryRaw<SavedForecast[]>`
        INSERT INTO app.forecasts (user_id, event_id, outcome_id)
        SELECT ${actor.userId}, id, ${outcomeId}
        FROM app.events
        WHERE id = ${eventId} AND status = 'open' AND clock_timestamp() < closes_at
        ON CONFLICT (user_id, event_id)
        DO UPDATE SET
          outcome_id = EXCLUDED.outcome_id,
          updated_at = CASE WHEN forecasts.outcome_id = EXCLUDED.outcome_id
            THEN forecasts.updated_at ELSE clock_timestamp() END
        RETURNING id, event_id AS "eventId", created_at AS "createdAt", updated_at AS "updatedAt"
      `;
      if (!savedForecast) throw closed();

      const { closesAt, outcomes } = await getQuotes(eventId);
      const quote = outcomes.find((entry) => entry.outcomeId === outcomeId);
      if (!quote) throw new Error('Missing coefficient for saved forecast');
      return {
        ...forecastDto(savedForecast, outcome),
        ...quote,
        closesAt,
        outcomes,
      };
    },

    async getMine(actor: Actor, eventId: number) {
      const forecast = await db.forecast.findUnique({
        where: { userId_eventId: { userId: actor.userId, eventId } },
        include: { outcome: { select: { id: true, name: true } } },
      });
      return forecast ? forecastDto(forecast, forecast.outcome) : null;
    },
  };
}
