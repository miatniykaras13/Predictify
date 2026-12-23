import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { createForecastsService } from '../forecasts/service.js';

const eventParams = z.strictObject({
  eventId: z.coerce.number().int().positive(),
});

const forecastBody = z.strictObject({
  outcomeId: z.number().int().positive(),
});

export async function forecastRoutes(app: FastifyInstance): Promise<void> {
  app.get('/events/:eventId/forecast', async (request) => {
    const { eventId } = eventParams.parse(request.params);

    return prisma.$transaction(async (tx) => {
      const actor = await requireActor(request, tx);
      return createForecastsService(tx).getMine(actor, eventId);
    });
  });

  app.put('/events/:eventId/forecast', async (request, reply) => {
    const { eventId } = eventParams.parse(request.params);
    const { outcomeId } = forecastBody.parse(request.body);

    const forecast = await prisma.$transaction(async (tx) => {
      const actor = await requireActor(request, tx, { lockUser: true });

      return createForecastsService(tx).save(
        actor,
        eventId,
        outcomeId,
      );
    });

    return reply.code(200).send(forecast);
  });
}