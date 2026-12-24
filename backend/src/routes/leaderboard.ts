import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/sessions.js';
import {
  findLeaderboardRank,
  listLeaderboard,
} from '../modules/results/leaderboard.js';

const integer = z.string().regex(/^\d+$/).transform(Number);
const filter = z.strictObject({
  categoryId: integer.pipe(z.int32().positive()).optional(),
});
const page = filter.extend({
  limit: integer.pipe(z.int().min(1).max(100)).default(20),
  offset: integer.pipe(z.int().nonnegative()).default(0),
});

export async function leaderboardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/leaderboard', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return listLeaderboard(page.parse(request.query));
  });
  app.get('/leaderboard/me', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const actor = await requireActor(request);
    const { categoryId } = filter.parse(request.query);
    return findLeaderboardRank(actor.userId, categoryId);
  });
}
