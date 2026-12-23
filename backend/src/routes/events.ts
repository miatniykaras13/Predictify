import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getOptionalActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { createCatalogService, EVENT_STATUSES } from '../events/catalog.js';
import { createRepositories } from '../repositories.js';

const querySchema = z.object({
  search: z.string().trim().max(200).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  status: z.enum(EVENT_STATUSES).optional(),
  scope: z.literal('managed').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
const idParam = z.object({ eventId: z.coerce.number().int().positive() });

const service = (origin: string) =>
  createCatalogService({ ...createRepositories(prisma), origin });

export async function eventRoutes(app: FastifyInstance): Promise<void> {
  app.get('/events', async (request) => {
    const actor = await getOptionalActor(request);
    return service(app.auth.origin).list(
      actor,
      querySchema.parse(request.query),
    );
  });

  app.get('/events/:eventId', async (request) => {
    const actor = await getOptionalActor(request);
    const { eventId } = idParam.parse(request.params);
    return service(app.auth.origin).get(actor, eventId);
  });
}
