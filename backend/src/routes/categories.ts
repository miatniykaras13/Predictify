import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/sessions.js';
import { createCategoriesService } from '../categories/service.js';
import { prisma } from '../db/prisma.js';
import { createRepositories, type Db } from '../repositories.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const listQuery = z.object({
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

const service = (db: Db) => createCategoriesService(createRepositories(db));

export async function categoryRoutes(app: FastifyInstance): Promise<void> {
  app.get('/categories', async (request) => {
    const { archived } = listQuery.parse(request.query);
    return service(prisma).list(archived);
  });

  app.post('/categories', async (request, reply) => {
    const actor = await requireActor(request);
    const body = created.parse(request.body);
    const category = await prisma.$transaction((tx) =>
      service(tx).create(actor, body),
    );
    return reply.code(201).send(category);
  });

  app.patch('/categories/:id', async (request) => {
    const actor = await requireActor(request);
    const { id } = idParam.parse(request.params);
    const body = patched.parse(request.body);
    return prisma.$transaction((tx) => service(tx).update(actor, id, body));
  });

  app.delete('/categories/:id', async (request, reply) => {
    const actor = await requireActor(request);
    const { id } = idParam.parse(request.params);
    await prisma.$transaction((tx) => service(tx).remove(actor, id));
    return reply.code(204).send();
  });
}
