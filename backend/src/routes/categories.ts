import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/sessions.js';
import { createCategoriesService } from '../categories/service.js';
import { prisma } from '../db/prisma.js';
import { discardImage } from '../images.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().nonnegative().default(0),
  archived: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
const created = z.strictObject({
  name: z.string(),
  description: z.string().max(1000).nullish(),
});
const patched = z.strictObject({
  name: z.string().optional(),
  description: z.string().max(1000).nullable().optional(),
  archived: z.boolean().optional(),
});

export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/categories', async (request) => {
    const { archived, limit, offset } = listQuery.parse(request.query);
    return prisma.$transaction(
      (tx) => createCategoriesService(tx).list(archived, limit, offset),
      { isolationLevel: 'RepeatableRead' },
    );
  });

  app.post('/categories', async (request, reply) => {
    const body = created.parse(request.body);
    const category = await prisma.$transaction(async (tx) =>
      createCategoriesService(tx).create(
        await requireActor(request, tx, { lockUser: true }),
        body,
      ),
    );
    return reply.code(201).send(category);
  });

  app.patch('/categories/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const body = patched.parse(request.body);
    const { category, images } = await prisma.$transaction(async (tx) =>
      createCategoriesService(tx).update(
        await requireActor(request, tx, { lockUser: true }),
        id,
        body,
      ),
    );
    for (const key of images)
      await discardImage(key).catch(() =>
        request.log.warn('Event image cleanup failed'),
      );
    return category;
  });

  app.delete('/categories/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    await prisma.$transaction(async (tx) =>
      createCategoriesService(tx).remove(
        await requireActor(request, tx, { lockUser: true }),
        id,
      ),
    );
    return reply.code(204).send();
  });
}
