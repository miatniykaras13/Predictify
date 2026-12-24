import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { z } from 'zod';
import { getOptionalActor, requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import {
  getEvent,
  listEvents,
  visibleEvent,
  EVENT_STATUSES,
} from '../events/catalog.js';
import { closeEvent } from '../events/closing.js';
import { createEventsService } from '../events/drafts.js';
import {
  discardImage,
  readImage,
  removeImageObject,
  uploadImage,
} from '../images.js';
import { getEventHistory } from '../events/history.js';
import {
  draftInput,
  outcomeInput,
  publishedTextInput,
} from '../events/validation.js';
import { HttpError } from '../http/errors.js';

const querySchema = z.strictObject({
  search: z.string().trim().max(200).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  status: z.enum(EVENT_STATUSES).optional(),
  scope: z.literal('managed').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
const idParam = z.object({ eventId: z.coerce.number().int().positive() });
const historyQuery = querySchema.pick({ limit: true, offset: true }).extend({
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});

export async function eventRoutes(app: FastifyInstance): Promise<void> {
  await app.register(multipart);
  app.addHook('onRequest', async (request, reply) => {
    if (request.headers.authorization)
      reply.header('Cache-Control', 'private, no-store');
  });
  app.post('/events/:eventId/close', async (request) => {
    const { eventId } = idParam.parse(request.params);
    await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      const { reason } = z
        .strictObject({ reason: z.string().trim().min(1).max(1000) })
        .parse(request.body);
      await closeEvent(db, eventId, { actor, reason });
    });
    return { eventId, status: 'awaiting_result' };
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

  app.get('/events/:eventId/history', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { eventId } = idParam.parse(request.params);
    const page = historyQuery.parse(request.query);
    return getEventHistory(request, eventId, page);
  });

  app.post('/events', async (request, reply) => {
    const body = draftInput.parse(request.body);
    const { actor, event } = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      const event = await createEventsService(db).createDraft(actor, body);
      return { actor, event };
    });
    return reply
      .code(201)
      .send(await getEvent(actor, event.id, app.auth.origin));
  });

  app.patch('/events/:eventId', async (request) => {
    const { eventId } = idParam.parse(request.params);
    const body = draftInput.parse(request.body);
    const { actor, id } = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      const event = await createEventsService(db).updateDraft(
        actor,
        eventId,
        body,
      );
      return { actor, id: event.id };
    });
    return getEvent(actor, id, app.auth.origin);
  });

  app.delete('/events/:eventId', async (request, reply) => {
    const { eventId } = idParam.parse(request.params);
    const event = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      return createEventsService(db).deleteDraft(actor, eventId);
    });
    if (event.imageKey)
      await discardImage(event.imageKey).catch(() =>
        request.log.warn('Event image cleanup failed'),
      );
    return reply.code(204).send();
  });

  app.patch('/events/:eventId/description', async (request) => {
    const { eventId } = idParam.parse(request.params);
    const body = publishedTextInput.parse(request.body);
    const actor = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      await createEventsService(db).updatePublishedText(actor, eventId, body);
      return actor;
    });
    return getEvent(actor, eventId, app.auth.origin);
  });

  app.post('/events/:eventId/publish', async (request) => {
    z.undefined().parse(request.body);
    const { eventId } = idParam.parse(request.params);
    const { actor, id } = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      const event = await createEventsService(db).publish(actor, eventId);
      return { actor, id: event.id };
    });
    return getEvent(actor, id, app.auth.origin);
  });

  app.post('/events/:eventId/outcomes', async (request, reply) => {
    const { eventId } = idParam.parse(request.params);
    const body = outcomeInput.parse(request.body);
    const outcome = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      return createEventsService(db).addOutcome(actor, eventId, body);
    });
    return reply.code(201).send({
      id: outcome.id,
      name: outcome.name,
      position: outcome.position,
    });
  });

  app.put('/events/:eventId/image', async (request) => {
    const { eventId } = idParam.parse(request.params);
    await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      await createEventsService(db).checkImageAccess(actor, eventId);
    });
    const key = await uploadImage(request);
    try {
      const { previousKey } = await prisma.$transaction(async (db) => {
        const actor = await requireActor(request, db, { lockUser: true });
        return createEventsService(db).setImage(actor, eventId, key);
      });
      if (previousKey)
        await discardImage(previousKey).catch(() =>
          request.log.warn('Event image cleanup failed'),
        );
      return { imageUrl: `${app.auth.origin}/api/events/${eventId}/image` };
    } catch (error) {
      await removeImageObject(key).catch(() =>
        request.log.warn('Event image cleanup failed'),
      );
      throw error;
    }
  });

  app.delete('/events/:eventId/image', async (request, reply) => {
    const { eventId } = idParam.parse(request.params);
    const { previousKey } = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      return createEventsService(db).clearImage(actor, eventId);
    });
    if (previousKey)
      await discardImage(previousKey).catch(() =>
        request.log.warn('Event image cleanup failed'),
      );
    return reply.code(204).send();
  });
}
