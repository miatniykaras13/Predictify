import type { FastifyInstance, FastifyRequest } from 'fastify';
import { requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { readEvent } from '../events/catalog.js';
import { applyResultCommand } from '../modules/results/commands.js';
import {
  cancelBody,
  confirmBody,
  correctBody,
  editBody,
  eventParams,
  type ResultCommand,
} from '../modules/results/schemas.js';

export async function resultRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
  });
  const run = (
    request: FastifyRequest,
    parse: (body: unknown) => ResultCommand,
  ) => {
    const { id } = eventParams.parse(request.params);
    return prisma.$transaction(async (db) => {
      const actor = await requireActor(request, db, { lockUser: true });
      await applyResultCommand(db, actor, id, parse(request.body));
      return readEvent(db, actor, id, app.auth.origin);
    });
  };

  app.post('/events/:id/result', async (request, reply) => {
    const event = await run(request, (body) => ({
      kind: 'confirm',
      input: confirmBody.parse(body),
    }));
    return reply.code(202).send(event);
  });
  app.post('/events/:id/result/correct', async (request, reply) => {
    const event = await run(request, (body) => ({
      kind: 'correct',
      input: correctBody.parse(body),
    }));
    return reply.code(202).send(event);
  });
  app.patch('/events/:id/result', (request) =>
    run(request, (body) => ({ kind: 'edit', input: editBody.parse(body) })),
  );
  app.post('/events/:id/cancel', (request) =>
    run(request, (body) => ({ kind: 'cancel', input: cancelBody.parse(body) })),
  );
}
