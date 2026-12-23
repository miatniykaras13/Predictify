import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../http/errors.js';

const query = z.strictObject({
  categoryId: z.coerce.number().int().positive().optional(),
  targetType: z.string().trim().min(1).max(32).optional(),
  targetId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});

type AuditRow = {
  id: number;
  occurredAt: Date;
  actorUserId: number | null;
  action: string;
  targetType: string;
  targetId: number;
  categoryId: number | null;
  reason: string | null;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
};

export async function auditRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });

  app.get('/audit-logs', async (request) => {
    const actor = await requireActor(request);
    if (actor.role === 'user')
      throw new HttpError(403, 'FORBIDDEN', 'Недостаточно полномочий.');
    const { categoryId, targetType, targetId, limit, offset } = query.parse(
      request.query,
    );
    const filters: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (categoryId !== undefined)
      filters.push(Prisma.sql`category_id = ${categoryId}`);
    if (targetType !== undefined)
      filters.push(Prisma.sql`target_type = ${targetType}`);
    if (targetId !== undefined)
      filters.push(Prisma.sql`target_id = ${targetId}`);
    if (actor.role === 'moderator') {
      if (!actor.categoryIds.length) return { items: [], total: 0 };
      filters.push(
        Prisma.sql`category_id IN (${Prisma.join(actor.categoryIds)})`,
      );
      // Draft history is visible to its author only; published event records
      // stay visible to every moderator of the assigned category.
      filters.push(Prisma.sql`(
        NOT (
          target_type = 'outcome'
          OR action LIKE 'draft.%'
          OR COALESCE(after->>'status', before->>'status') = 'draft'
        )
        OR COALESCE(
          (after->>'authorId')::int,
          (before->>'authorId')::int
        ) = ${actor.userId}
      )`);
    }
    const where = Prisma.join(filters, ' AND ');
    const [count] = await prisma.$queryRaw<[{ total: number }]>`
      SELECT COUNT(*)::int AS total
      FROM app.audit_logs
      WHERE ${where}`;
    const rows = await prisma.$queryRaw<AuditRow[]>`
      SELECT
        id,
        occurred_at AS "occurredAt",
        actor_user_id AS "actorUserId",
        action,
        target_type AS "targetType",
        target_id AS "targetId",
        category_id AS "categoryId",
        reason,
        before,
        after
      FROM app.audit_logs
      WHERE ${where}
      ORDER BY occurred_at ASC, id ASC
      LIMIT ${limit} OFFSET ${offset}`;
    return {
      items: rows.map((row) => ({
        ...row,
        occurredAt: row.occurredAt.toISOString(),
      })),
      total: count.total,
    };
  });
}
