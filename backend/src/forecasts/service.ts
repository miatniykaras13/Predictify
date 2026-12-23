
import type { Prisma } from '../../generated/prisma/client.js';
import type { Actor } from '../auth/sessions.js';
import { HttpError } from '../http/errors.js';

export type ForecastDto = {
  id: number;
  eventId: number;
  outcome: {
    id: number;
    name: string;
  };
  createdAt: string;
  updatedAt: string;
};

type LockedEvent = {
  id: number;
  status: string;
  closesAt: Date | null;
  serverNow: Date;
};

type SavedForecast = {
  id: number;
  eventId: number;
  outcomeId: number;
  createdAt: Date;
  updatedAt: Date;
};

export function createForecastsService(db: Prisma.TransactionClient) {
  async function lockOpenEvent(eventId: number): Promise<LockedEvent> {
    const rows = await db.$queryRaw<LockedEvent[]>`
      SELECT
        id,
        status,
        closes_at AS "closesAt",
        clock_timestamp() AS "serverNow"
      FROM app.events
      WHERE id = ${eventId}
      FOR UPDATE
    `;

    const event = rows[0];

    if (!event)
      throw new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');

    if (
      event.status !== 'open' ||
      !event.closesAt ||
      event.serverNow.getTime() >= event.closesAt.getTime()
    )
      throw new HttpError(
        409,
        'CONFLICT',
        'Приём прогнозов по этому событию завершён.',
      );

    return event;
  }

  function dto(
    forecast: SavedForecast,
    outcome: { id: number; name: string },
  ): ForecastDto {
    return {
      id: forecast.id,
      eventId: forecast.eventId,
      outcome,
      createdAt: forecast.createdAt.toISOString(),
      updatedAt: forecast.updatedAt.toISOString(),
    };
  }

  return {
    save: async (
      actor: Actor,
      eventId: number,
      outcomeId: number,
    ): Promise<ForecastDto> => {
      await lockOpenEvent(eventId);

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

      const rows = await db.$queryRaw<SavedForecast[]>`
        INSERT INTO app.forecasts (user_id, event_id, outcome_id)
        VALUES (${actor.userId}, ${eventId}, ${outcomeId})
        ON CONFLICT (user_id, event_id)
        DO UPDATE SET
          outcome_id = EXCLUDED.outcome_id,
          updated_at = clock_timestamp()
        RETURNING
          id,
          event_id AS "eventId",
          outcome_id AS "outcomeId",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
      `;

      const savedForecast = rows[0];

if (!savedForecast)
  throw new HttpError(
    500,
    'INTERNAL_SERVER_ERROR',
    'Не удалось сохранить прогноз.',
  );

return dto(savedForecast, outcome);
    },

    getMine: async (
      actor: Actor,
      eventId: number,
    ): Promise<ForecastDto | null> => {
      const forecast = await db.forecast.findUnique({
        where: {
          userId_eventId: {
            userId: actor.userId,
            eventId,
          },
        },
        include: {
          outcome: {
            select: { id: true, name: true },
          },
        },
      });

      if (!forecast) return null;

      return dto(forecast, forecast.outcome);
    },
  };
}
