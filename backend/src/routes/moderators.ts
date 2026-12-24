import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { requireAdmin } from '../access.js';
import { avatarUrl } from '../auth/avatars.js';
import { requireActor } from '../auth/sessions.js';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../http/errors.js';

const id = z.number().int().positive().max(2147483647);
const params = z.object({ id: z.coerce.number().pipe(id) });
const role = z.enum(['user', 'moderator']);
const query = z.strictObject({
  role: z.enum(['user', 'moderator', 'admin']).optional(),
  search: z
    .string()
    .trim()
    .max(100)
    .refine((s) => !s.includes('\0'))
    .default(''),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});
const categories = z.strictObject({
  categoryIds: z.array(id).refine((ids) => new Set(ids).size === ids.length),
});
const select = {
  id: true,
  displayName: true,
  avatarKey: true,
  role: true,
  assignments: { select: { categoryId: true }, orderBy: { categoryId: 'asc' } },
} as const;
type ManagedUser = Prisma.UserGetPayload<{ select: typeof select }>;
function snapshot(user: ManagedUser) {
  return {
    role: user.role,
    categoryIds: user.assignments.map((a) => a.categoryId),
  };
}
async function view(user: ManagedUser) {
  return {
    id: user.id,
    displayName: user.displayName,
    avatarUrl: await avatarUrl(user.avatarKey),
    ...snapshot(user),
  };
}
async function target(
  db: Prisma.TransactionClient,
  userId: number,
  lock = false,
) {
  if (lock)
    await db.$executeRaw`SELECT id FROM app.users WHERE id=${userId} FOR UPDATE`;
  const user = await db.user.findUnique({ where: { id: userId }, select });
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'Пользователь не найден.');
  return user;
}

export async function moderatorRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_, reply) => {
    reply.header('Cache-Control', 'no-store');
  });
  app.get('/users', async (req) => {
    requireAdmin(await requireActor(req));
    const { role, search, limit, offset } = query.parse(req.query);
    const where: Prisma.UserWhereInput = { role };
    if (search) {
      where.OR = [
        {
          displayName: {
            contains: search.replace(/[\\%_]/g, '\\$&'),
            mode: 'insensitive',
          },
        },
      ];
      if (/^\d+$/.test(search) && id.safeParse(Number(search)).success)
        where.OR.push({ id: Number(search) });
    }
    const [total, rows] = await prisma.$transaction(
      [
        prisma.user.count({ where }),
        prisma.user.findMany({
          where,
          select,
          orderBy: { id: 'asc' },
          take: limit,
          skip: offset,
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { items: await Promise.all(rows.map(view)), total };
  });
  app.get('/users/:id/categories', async (req) => {
    const actor = await requireActor(req);
    const { id } = params.parse(req.params);
    if (actor.userId === id && actor.role === 'moderator')
      return { categoryIds: actor.categoryIds };
    requireAdmin(actor);
    return { categoryIds: snapshot(await target(prisma, id)).categoryIds };
  });
  app.patch('/users/:id/role', async (req) => {
    const result = await prisma.$transaction(async (db) => {
      const actor = await requireActor(req, db, { lockUser: true });
      requireAdmin(actor);
      const { id } = params.parse(req.params);
      const { role: next } = z.strictObject({ role }).parse(req.body);
      const user = await target(db, id, true);
      if (user.role === 'admin')
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Нельзя изменить роль администратора.',
        );
      if (user.role === next) return user;
      if (next === 'user')
        await db.moderatorCategory.deleteMany({ where: { userId: id } });
      const updated = await db.user.update({
        where: { id },
        data: { role: next },
        select,
      });
      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'user.role_changed',
          targetType: 'user',
          targetId: id,
          before: snapshot(user),
          after: snapshot(updated),
        },
      });
      return updated;
    });
    return view(result);
  });
  app.put('/users/:id/categories', async (req) =>
    prisma.$transaction(async (db) => {
      const actor = await requireActor(req, db, { lockUser: true });
      requireAdmin(actor);
      const { id: userId } = params.parse(req.params);
      const { categoryIds } = categories.parse(req.body);
      categoryIds.sort((a, b) => a - b);
      // Match category deletion's lock order. Archived categories still need moderators.
      if (categoryIds.length) {
        const found = await db.$queryRaw<
          { id: number }[]
        >`SELECT id FROM app.categories WHERE id IN (${Prisma.join(categoryIds)}) ORDER BY id FOR KEY SHARE`;
        if (found.length !== categoryIds.length)
          throw new HttpError(404, 'NOT_FOUND', 'Категория не найдена.');
      }
      const user = await target(db, userId, true);
      if (user.role !== 'moderator')
        throw new HttpError(
          409,
          'INVALID_USER_ROLE',
          'Назначать категории можно только модератору.',
        );
      const before = snapshot(user);
      const existing = new Set(before.categoryIds);
      const added = categoryIds.filter((id) => !existing.has(id));
      if (!added.length && categoryIds.length === existing.size)
        return { categoryIds };
      await db.moderatorCategory.deleteMany({
        where: { userId, categoryId: { notIn: categoryIds } },
      });
      if (added.length)
        await db.moderatorCategory.createMany({
          data: added.map((categoryId) => ({ userId, categoryId })),
        });
      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'moderator.categories_changed',
          targetType: 'user',
          targetId: userId,
          before,
          after: { role: user.role, categoryIds },
        },
      });
      return { categoryIds };
    }),
  );
}
