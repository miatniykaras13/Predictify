import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getOptionalActor, requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import {
  getEvent,
  listEvents,
  visibleEvent,
  EVENT_STATUSES,
} from '../events/catalog.js';
import { readImage } from '../images.js';
import { HttpError } from '../http/errors.js';
import { closeEvent } from '../events/closing.js';

const querySchema = z.strictObject({
  search: z.string().trim().max(200).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  status: z.enum(EVENT_STATUSES).optional(),
  scope: z.literal('managed').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
const idParam = z.object({ eventId: z.coerce.number().int().positive() });

export async function eventRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    if (request.headers.authorization)
      reply.header('Cache-Control', 'private, no-store');
  });
  app.post('/events/:eventId/close', async (request) => {
    const actor = await requireActor(request);
    const { eventId } = idParam.parse(request.params);
    const body = z
      .strictObject({ reason: z.string().trim().min(1).max(1000) })
      .parse(request.body);
    return closeEvent(eventId, actor, body.reason);
  });

  app.get('/events', async (request) => {
    const actor = await getOptionalActor(request);
    return listEvents(actor, querySchema.parse(request.query), app.auth.origin);
  });

  app.get('/events/:eventId', async (request) => {
    const actor = await getOptionalActor(request);
    const { eventId } = idParam.parse(request.params);
    return getEvent(actor, eventId, app.auth.origin);
  });

  app.get('/events/:eventId/outcomes', async (request) => {
    const { eventId } = idParam.parse(request.params);
    const { outcomes } = await getEvent(
      await getOptionalActor(request),
      eventId,
      app.auth.origin,
    );
    const { limit, offset } = querySchema
      .pick({ limit: true, offset: true })
      .parse(request.query);
    return {
      items: outcomes.slice(offset, offset + limit),
      total: outcomes.length,
    };
  });

  app.get('/events/:eventId/image', async (request, reply) => {
    const { eventId } = idParam.parse(request.params);
    const event = await prisma.event.findUnique({
      where: visibleEvent(await getOptionalActor(request), eventId),
      select: { imageKey: true },
    });
    if (!event?.imageKey)
      throw new HttpError(404, 'NOT_FOUND', 'Изображение не найдено.');
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .type('image/webp')
      .send(await readImage(event.imageKey));
  });
}
