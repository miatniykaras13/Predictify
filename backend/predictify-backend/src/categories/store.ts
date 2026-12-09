import type { Category } from './model.js';

export type NewCategory = {
  name: string;
  description: string | null;
};

export type CategoryChanges = {
  name?: string;
  description?: string | null;
};

export interface CategoriesStore {
  list(): Category[];
  find(id: string): Category | undefined;
  create(input: NewCategory): Category;
  update(id: string, changes: CategoryChanges): Category;
  setArchived(id: string, archived: boolean): Category;
  remove(id: string): void;
}

/**
 * Process-local storage used until the PostgreSQL schema from #10/#12 can be
 * applied. The owner asked not to change the database schema in this change,
 * so the API and business rules are implemented behind this store instead.
 * Data is lost when the process restarts.
 */
export function createInMemoryCategoriesStore(): CategoriesStore {
  let nextId = 1n;
  const items = new Map<string, Category>();

  const copy = (category: Category): Category => ({ ...category });

  const get = (id: string): Category => {
    const category = items.get(id);
    if (!category) {
      throw new Error(`Category ${id} does not exist`);
    }
    return category;
  };

  return {
    list() {
      return [...items.values()].map(copy);
    },
    find(id) {
      const category = items.get(id);
      return category ? copy(category) : undefined;
    },
    create(input) {
      const category: Category = {
        id: (nextId++).toString(),
        name: input.name,
        description: input.description,
        archived: false,
      };
      items.set(category.id, category);
      return copy(category);
    },
    update(id, changes) {
      const current = get(id);
      const next: Category = {
        ...current,
        ...(changes.name === undefined ? {} : { name: changes.name }),
        ...(changes.description === undefined
          ? {}
          : { description: changes.description }),
      };
      items.set(id, next);
      return copy(next);
    },
    setArchived(id, archived) {
      const next = { ...get(id), archived };
      items.set(id, next);
      return copy(next);
    },
    remove(id) {
      items.delete(id);
    },
  };
}
