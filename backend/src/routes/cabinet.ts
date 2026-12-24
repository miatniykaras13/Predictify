import type { FastifyInstance, FastifyRequest } from 'fastify';
import { requireOwner } from '../access.js';
import { requireActor } from '../auth/sessions.js';
import { listHistory } from '../modules/cabinet/history.js';
import { historyQuery, ownerParams } from '../modules/cabinet/schemas.js';
import { getStats } from '../modules/cabinet/stats.js';

async function ownerId(request: FastifyRequest) {
  const actor = await requireActor(request);
  const { id } = ownerParams.parse(request.params);
  requireOwner(actor, id);
  return id;
}

export async function cabinetRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
  });
  app.get('/users/:id/stats', async (request) =>
    getStats(await ownerId(request)),
  );
  app.get('/users/:id/forecasts', async (request) => {
    const id = await ownerId(request);
    return listHistory(id, historyQuery.parse(request.query));
  });
}
