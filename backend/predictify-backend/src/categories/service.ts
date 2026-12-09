import { HttpError } from '../http/errors.js';
import {
  categoryNameKey,
  normalizeCategoryName,
  type Category,
} from './model.js';
import type { CategoriesStore } from './store.js';

const nameLimit = 120;
const descriptionLimit = 2000;
const reasonLimit = 1000;

export interface CategoryUsage {
  /** Any event, including a draft, blocks physical deletion. */
  hasEvents(categoryId: string): boolean;
  /** Archived categories stay visible publicly only for published events. */
  hasPublishedEvents(categoryId: string): boolean;
}

export const noCategoryUsage: CategoryUsage = {
  hasEvents: () => false,
  hasPublishedEvents: () => false,
};

function readName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpError(
      400,
      'INVALID_CATEGORY_NAME',
      'Category name must be a string',
    );
  }
  const name = normalizeCategoryName(value);
  if (!name) {
    throw new HttpError(
      400,
      'INVALID_CATEGORY_NAME',
      'Category name must not be empty',
    );
  }
  if (name.length > nameLimit) {
    throw new HttpError(
      400,
      'INVALID_CATEGORY_NAME',
      `Category name must be at most ${nameLimit} characters`,
    );
  }
  return name;
}

function readDescription(value: unknown): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new HttpError(
      400,
      'INVALID_CATEGORY_DESCRIPTION',
      'Category description must be a string or null',
    );
  }
  const description = value.trim();
  if (!description) {
    return null;
  }
  if (description.length > descriptionLimit) {
    throw new HttpError(
      400,
      'INVALID_CATEGORY_DESCRIPTION',
      `Category description must be at most ${descriptionLimit} characters`,
    );
  }
  return description;
}

function readReason(value: string): string {
  const reason = value.trim();
  if (!reason) {
    throw new HttpError(400, 'INVALID_REASON', 'Reason must not be empty');
  }
  if (reason.length > reasonLimit) {
    throw new HttpError(
      400,
      'INVALID_REASON',
      `Reason must be at most ${reasonLimit} characters`,
    );
  }
  return reason;
}

function compareIds(left: string, right: string): number {
  const a = BigInt(left);
  const b = BigInt(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareCategories(left: Category, right: Category): number {
  const leftKey = categoryNameKey(left.name);
  const rightKey = categoryNameKey(right.name);
  if (leftKey !== rightKey) {
    return leftKey < rightKey ? -1 : 1;
  }
  return compareIds(left.id, right.id);
}

/** Domain rules for category management; see docs/categories-and-event-lifecycle.md. */
export function createCategoriesService(
  store: CategoriesStore,
  usage: CategoryUsage = noCategoryUsage,
) {
  function findOrThrow(id: string): Category {
    const category = store.find(id);
    if (!category) {
      throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    }
    return category;
  }

  function findByName(name: string, exceptId?: string): Category | undefined {
    const key = categoryNameKey(name);
    return store
      .list()
      .find(
        (category) =>
          category.id !== exceptId && categoryNameKey(category.name) === key,
      );
  }

  function ensureNameIsFree(name: string, exceptId?: string): void {
    if (findByName(name, exceptId)) {
      throw new HttpError(
        409,
        'CATEGORY_EXISTS',
        'Category name is already in use',
      );
    }
  }

  return {
    find(id: string): Category | undefined {
      return store.find(id);
    },

    listAll(): Category[] {
      return store.list().sort(compareCategories);
    },

    listPublic(): Category[] {
      return store
        .list()
        .filter(
          (category) =>
            !category.archived || usage.hasPublishedEvents(category.id),
        )
        .sort(compareCategories);
    },

    create(input: { name: string; description?: string | null }): Category {
      const name = readName(input.name);
      ensureNameIsFree(name);
      return store.create({
        name,
        description:
          input.description === undefined
            ? null
            : readDescription(input.description),
      });
    },

    update(
      id: string,
      changes: { name?: string; description?: string | null },
    ): Category {
      const category = findOrThrow(id);
      if (changes.name === undefined && changes.description === undefined) {
        throw new HttpError(
          400,
          'INVALID_INPUT',
          'At least one category field is required',
        );
      }

      let name = category.name;
      if (changes.name !== undefined) {
        name = readName(changes.name);
        ensureNameIsFree(name, id);
      }

      return store.update(id, {
        name,
        description:
          changes.description === undefined
            ? category.description
            : readDescription(changes.description),
      });
    },

    archive(id: string, reason: string): Category {
      readReason(reason);
      const category = findOrThrow(id);
      return category.archived
        ? category
        : store.setArchived(category.id, true);
    },

    restore(id: string, reason: string): Category {
      readReason(reason);
      const category = findOrThrow(id);
      return category.archived
        ? store.setArchived(category.id, false)
        : category;
    },

    remove(id: string): void {
      findOrThrow(id);
      if (usage.hasEvents(id)) {
        throw new HttpError(
          409,
          'CATEGORY_HAS_EVENTS',
          'Category with related events cannot be deleted',
        );
      }
      store.remove(id);
    },
  };
}

export type CategoriesService = ReturnType<typeof createCategoriesService>;
