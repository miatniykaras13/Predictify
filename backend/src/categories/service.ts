import { Prisma } from '../../generated/prisma/client.js';
import type { CategoryModel } from '../../generated/prisma/models.js';
import type { Actor } from '../auth/sessions.js';
import { requireAdmin } from '../access.js';
import { HttpError } from '../http/errors.js';
import type { AuditRepository, CategoryRepository } from '../repositories.js';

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
  name: category.name,
  description: category.description,
  archivedAt: category.archivedAt?.toISOString() ?? null,
});

export function createCategoriesService(deps: {
  categories: CategoryRepository;
  audit: AuditRepository;
}) {
  const { categories, audit } = deps;

  function descriptionText(value: string | null | undefined): string | null {
    const text = value?.trim() ?? '';
    if (text.length > 1000)
      throw new HttpError(400, 'VALIDATION_ERROR', 'Описание слишком длинное.');
    return text || null;
  }

  return {
    list: async (archived?: boolean): Promise<CategoryDto[]> =>
      (await categories.list())
        .filter((category) =>
          archived === undefined
            ? true
            : (category.archivedAt !== null) === archived,
        )
        .map(dto),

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
      const category = await categories.create({
        name,
        normalizedName: key(name),
        description,
      });
      await audit.create({
        actorUserId: actor.userId,
        action: 'category.created',
        targetType: 'category',
        targetId: category.id,
        categoryId: category.id,
        after: snapshot(category),
      });
      return dto(category);
    },

    update: async (
      actor: Actor,
      id: number,
      input: CategoryPatch,
    ): Promise<CategoryDto> => {
      requireAdmin(actor);
      const current = await categories.findById(id);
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
        updated = await categories.update(id, {
          name,
          normalizedName: key(name),
          description,
          archivedAt,
        });
      }

      if (archived && current.archivedAt === null) {
        const drafts = await categories.deleteDrafts(id);
        for (const draft of drafts) {
          await audit.create({
            actorUserId: actor.userId,
            action: 'draft.deleted',
            targetType: 'event',
            targetId: draft.id,
            categoryId: id,
            reason: 'category_archived',
            before: {
              question: draft.question,
              authorId: draft.authorId,
            },
            after: Prisma.DbNull,
          });
        }
      }

      if (changed) {
        await audit.create({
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
        });
      }
      return dto(updated);
    },

    remove: async (actor: Actor, id: number): Promise<void> => {
      requireAdmin(actor);
      const current = await categories.findById(id);
      if (!current)
        throw new HttpError(404, 'NOT_FOUND', 'Категория не найдена.');
      if ((await categories.countEvents(id)) > 0)
        throw new HttpError(
          409,
          'CONFLICT',
          'Нельзя удалить категорию со связанными событиями.',
        );
      await categories.delete(id);
      await audit.create({
        actorUserId: actor.userId,
        action: 'category.deleted',
        targetType: 'category',
        targetId: id,
        categoryId: id,
        before: snapshot(current),
        after: Prisma.DbNull,
      });
    },
  };
}
