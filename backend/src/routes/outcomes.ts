import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { createEventsService } from '../events/drafts.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const patchInput = z.strictObject({
  name: z.string().max(200).optional(),
  position: z.number().int().positive().optional(),
});

export async function outcomeRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
  });

  app.patch('/outcomes/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const body = patchInput.parse(request.body);
    const outcome = await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      return createEventsService(db).updateOutcome(actor, id, body);
    });
    return {
      id: outcome.id,
      name: outcome.name,
      position: outcome.position,
    };
  });

  app.delete('/outcomes/:id', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    await prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      await createEventsService(db).deleteOutcome(actor, id);
    });
    return reply.code(204).send();
  });
}
