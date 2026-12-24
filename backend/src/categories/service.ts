import { Prisma } from '../../generated/prisma/client.js';
import type { CategoryModel } from '../../generated/prisma/models.js';
import type { Actor } from '../auth/sessions.js';
import { requireAdmin } from '../access.js';
import { HttpError } from '../http/errors.js';

export type CategoryInput = {
  name: string;
  description?: string | null;
};
export type CategoryPatch = Partial<CategoryInput> & { archived?: boolean };
export type CategoryDto = {
  id: number;
  name: string;
  description: string | null;
  archivedAt: string | null;
};

export function normalizeName(value: string): string | null {
  const clean = value.trim().replace(/\s+/gu, ' ');
  return clean.length > 0 && clean.length <= 200 ? clean : null;
}

const key = (value: string) => value.toLowerCase();
const snapshot = (category: CategoryModel) => ({
  name: category.name,
  description: category.description,
  archivedAt: category.archivedAt?.toISOString() ?? null,
});
const dto = (category: CategoryModel): CategoryDto => ({
  id: category.id,
  ...snapshot(category),
});

async function saveCategory(operation: Promise<CategoryModel>) {
  try {
    return await operation;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new HttpError(
        409,
        'CONFLICT',
        'Категория с таким названием уже существует.',
      );
    throw error;
  }
}

export function createCategoriesService(db: Prisma.TransactionClient) {
  async function lockCategory(id: number) {
    await db.$executeRaw`SELECT id FROM app.categories WHERE id = ${id} FOR UPDATE`;
    return db.category.findUnique({ where: { id } });
  }

  function descriptionText(value: string | null | undefined): string | null {
    const text = value?.trim() ?? '';
    if (text.length > 1000)
      throw new HttpError(400, 'VALIDATION_ERROR', 'Описание слишком длинное.');
    return text || null;
  }

  return {
    list: async (
      archived: boolean | undefined,
      limit: number,
      offset: number,
    ) => {
      const where =
        archived === undefined
          ? {}
          : { archivedAt: archived ? { not: null } : null };
      const total = await db.category.count({ where });
      const rows = await db.category.findMany({
        where,
        take: limit,
        skip: offset,
        orderBy: { id: 'asc' },
      });
      return { items: rows.map(dto), total };
    },

    create: async (
      actor: Actor,
      input: CategoryInput,
    ): Promise<CategoryDto> => {
      requireAdmin(actor);
      const name = normalizeName(input.name ?? '');
      if (!name)
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Укажите название категории.',
        );
      const description = descriptionText(input.description);
      const category = await saveCategory(
        db.category.create({
          data: {
            name,
            normalizedName: key(name),
            description,
          },
        }),
      );
      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'category.created',
          targetType: 'category',
          targetId: category.id,
          categoryId: category.id,
          after: snapshot(category),
        },
      });
      return dto(category);
    },

    update: async (actor: Actor, id: number, input: CategoryPatch) => {
      requireAdmin(actor);
      const current = await lockCategory(id);
      if (!current)
        throw new HttpError(404, 'NOT_FOUND', 'Категория не найдена.');

      const name =
        input.name === undefined ? current.name : normalizeName(input.name);
      if (!name)
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Укажите название категории.',
        );
      const description =
        input.description === undefined
          ? current.description
          : descriptionText(input.description);
      const archived =
        input.archived === undefined
          ? current.archivedAt !== null
          : input.archived;
      const archivedAt = archived ? (current.archivedAt ?? new Date()) : null;

      const changed =
        name !== current.name ||
        description !== current.description ||
        archivedAt?.getTime() !== current.archivedAt?.getTime();
      let updated = current;
      if (changed) {
        updated = await saveCategory(
          db.category.update({
            where: { id },
            data: {
              name,
              normalizedName: key(name),
              description,
              archivedAt,
            },
          }),
        );
      }

      const images: string[] = [];
      if (archived && current.archivedAt === null) {
        await db.$executeRaw`SELECT id FROM app.events WHERE category_id = ${id} AND status = 'draft' FOR UPDATE`;
        const drafts = await db.event.findMany({
          where: { categoryId: id, status: 'draft' },
          include: { outcomes: true },
        });
        await db.event.deleteMany({
          where: { id: { in: drafts.map((draft) => draft.id) } },
        });
        for (const draft of drafts) {
          if (draft.imageKey) images.push(draft.imageKey);
          await db.auditLog.create({
            data: {
              actorUserId: actor.userId,
              action: 'draft.deleted',
              targetType: 'event',
              targetId: draft.id,
              categoryId: id,
              reason: 'category_archived',
              before: {
                ...draft,
                createdAt: draft.createdAt.toISOString(),
                updatedAt: draft.updatedAt.toISOString(),
                publishedAt: draft.publishedAt?.toISOString() ?? null,
                closedAt: draft.closedAt?.toISOString() ?? null,
                closesAt: draft.closesAt?.toISOString() ?? null,
                expectedResultAt: draft.expectedResultAt?.toISOString() ?? null,
              },
              after: Prisma.DbNull,
            },
          });
        }
      }

      if (changed) {
        await db.auditLog.create({
          data: {
            actorUserId: actor.userId,
            action:
              archived && current.archivedAt === null
                ? 'category.archived'
                : !archived && current.archivedAt !== null
                  ? 'category.restored'
                  : 'category.updated',
            targetType: 'category',
            targetId: id,
            categoryId: id,
            before: snapshot(current),
            after: snapshot(updated),
          },
        });
      }
      return { category: dto(updated), images };
    },

    remove: async (actor: Actor, id: number): Promise<void> => {
      requireAdmin(actor);
      const current = await lockCategory(id);
      if (!current)
        throw new HttpError(404, 'NOT_FOUND', 'Категория не найдена.');
      if ((await db.event.count({ where: { categoryId: id } })) > 0)
        throw new HttpError(
          409,
          'CONFLICT',
          'Нельзя удалить категорию со связанными событиями.',
        );
      // The category lock prevents new assignments while we lock affected moderators.
      await db.$queryRaw`SELECT id FROM app.users WHERE id IN (SELECT user_id FROM app.moderator_categories WHERE category_id = ${id}) ORDER BY id FOR UPDATE`;
      const removed = await db.$queryRaw<
        { userId: number }[]
      >`DELETE FROM app.moderator_categories WHERE category_id = ${id} RETURNING user_id AS "userId"`;
      if (removed.length)
        await db.auditLog.createMany({
          data: removed.map(({ userId }) => ({
            actorUserId: actor.userId,
            action: 'moderator.category_removed',
            targetType: 'user',
            targetId: userId,
            categoryId: id,
            reason: 'category_deleted',
            before: { categoryId: id, name: current.name },
            after: Prisma.DbNull,
          })),
        });
      await db.category.delete({ where: { id } });
      await db.auditLog.create({
        data: {
          actorUserId: actor.userId,
          action: 'category.deleted',
          targetType: 'category',
          targetId: id,
          categoryId: id,
          before: snapshot(current),
          after: Prisma.DbNull,
        },
      });
    },
  };
}
