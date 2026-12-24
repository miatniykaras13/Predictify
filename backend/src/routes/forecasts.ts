import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { createForecastsService } from '../forecasts/service.js';

const eventParams = z.strictObject({
  eventId: z.coerce.number().int().positive().max(2147483647),
});
const forecastBody = z.strictObject({
  outcomeId: z.number().int().positive().max(2147483647),
});

export async function forecastRoutes(app: FastifyInstance): Promise<void> {
  app.get('/events/:eventId/forecast', async (request, reply) => {
    const actor = await requireActor(request);
    const { eventId } = eventParams.parse(request.params);
    const forecast = await createForecastsService(prisma).getMine(
      actor,
      eventId,
    );
    return reply
      .header('Cache-Control', 'private, no-store')
      .type('application/json')
      .send(forecast ?? 'null');
  });

  app.get('/events/:eventId/forecast-quotes', async (request, reply) => {
    const actor = await requireActor(request);
    const { eventId } = eventParams.parse(request.params);
    reply.header('Cache-Control', 'private, no-store');
    return createForecastsService(prisma).getQuotes(actor, eventId);
  });

  app.put('/events/:eventId/forecast', async (request) =>
    prisma.$transaction(async (tx) => {
      const actor = await requireActor(request, tx, { lockUser: true });
      const { eventId } = eventParams.parse(request.params);
      const { outcomeId } = forecastBody.parse(request.body);
      return createForecastsService(tx).save(actor, eventId, outcomeId);
    }),
  );
}
