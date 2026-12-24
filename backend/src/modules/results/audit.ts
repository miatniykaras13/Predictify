import type { Prisma } from '../../../generated/prisma/client.js';
import type { Db } from './type.js';

export function auditResult(
  db: Db,
  event: { id: number; categoryId: number },
  changes: {
    action: string;
    actorUserId: number | null;
    reason: string | null;
    before: Prisma.InputJsonObject;
    after: Prisma.InputJsonObject;
  },
) {
  return db.auditLog.create({
    data: {
      ...changes,
      targetType: 'event',
      targetId: event.id,
      categoryId: event.categoryId,
    },
  });
}
