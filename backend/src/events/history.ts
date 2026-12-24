import type { FastifyRequest } from 'fastify';
import { Prisma } from '../../generated/prisma/client.js';
import { requireCategoryAccess } from '../access.js';
import { requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../http/errors.js';
import { EVENT_STATUSES } from './catalog.js';

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');

export function getEventHistory(
  request: FastifyRequest,
  eventId: number,
  { limit, offset }: { limit: number; offset: number },
) {
  return prisma.$transaction(
    async (db) => {
      const actor = await requireActor(request, db);
      if (actor.role === 'user')
        throw new HttpError(403, 'FORBIDDEN', 'Недостаточно полномочий.');

      const admin = actor.role === 'admin';
      const event = await db.event.findUnique({
        where: { id: eventId },
        select: { authorId: true, categoryId: true, status: true },
      });
      let where: Prisma.AuditLogWhereInput = {
        targetType: 'event',
        targetId: eventId,
      };

      if (event?.status === 'draft') {
        if (
          !admin &&
          (event.authorId !== actor.userId ||
            !actor.categoryIds.includes(event.categoryId))
        )
          throw notFound();
      } else if (event) {
        requireCategoryAccess(actor, event.categoryId);
      }

      if (!admin) {
        const ownRecords: Prisma.AuditLogWhereInput = {
          OR: [
            { before: { path: ['authorId'], equals: actor.userId } },
            { after: { path: ['authorId'], equals: actor.userId } },
          ],
        };
        const publishedRecords: Prisma.AuditLogWhereInput = {
          OR: [
            {
              action: {
                in: [
                  'event.published',
                  'event.updated',
                  'event.closed',
                  'event.auto_closed',
                  'event.cancelled',
                  'result.confirmed',
                  'result.corrected',
                  'result.edited',
                  'result.completed',
                ],
              },
            },
            {
              action: { in: ['event.image.updated', 'event.image.deleted'] },
              OR: EVENT_STATUSES.filter((status) => status !== 'draft').map(
                (status) => ({
                  after: { path: ['status'], equals: status },
                }),
              ),
            },
          ],
        };
        where = {
          ...where,
          categoryId: { in: actor.categoryIds },
          ...(event && event.status !== 'draft'
            ? { OR: [ownRecords, publishedRecords] }
            : ownRecords),
        };
      }

      const total = await db.auditLog.count({ where });
      if (!event && total === 0) throw notFound();
      const rows = await db.auditLog.findMany({
        where,
        skip: offset,
        take: limit,
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      });
      return {
        total,
        items: rows.map((row) => ({
          ...row,
          occurredAt: row.occurredAt.toISOString(),
          before:
            row.action === 'event.published' &&
            !admin &&
            event?.authorId !== actor.userId
              ? null
              : row.before,
        })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
