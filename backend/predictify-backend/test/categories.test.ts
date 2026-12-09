import { describe, expect, it, vi } from 'vitest';
import type { AccessControl } from '../src/access/access.js';
import { createCategoriesService } from '../src/categories/service.js';
import { createInMemoryCategoriesStore } from '../src/categories/store.js';
import { HttpError } from '../src/http/errors.js';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://localhost/predictify';
  process.env.AUTH_ACCESS_TOKEN_SECRET = 'ca'.repeat(32);
  process.env.AUTH_APP_ORIGIN = 'http://127.0.0.1:5173';
});

const { buildApp } = await import('../src/app.js');

const adminAccess: AccessControl = {
  requireAdmin: async () => ({ userId: '1', role: 'admin' }),
  requireModerator: async () => ({ userId: '1', role: 'admin' }),
};

const forbiddenAccess: AccessControl = {
  requireAdmin: async () => {
    throw new HttpError(403, 'FORBIDDEN', 'Administrator role required');
  },
  requireModerator: async () => {
    throw new HttpError(403, 'FORBIDDEN', 'Moderator role required');
  },
};

function buildTestApp(access: AccessControl = adminAccess) {
  return buildApp({ access });
}

async function createCategory(
  app: ReturnType<typeof buildTestApp>,
  payload: Record<string, unknown>,
) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/admin/categories',
    payload,
  });
  expect(response.statusCode).toBe(201);
  return response.json() as {
    id: string;
    name: string;
    description: string | null;
    archived: boolean;
  };
}

describe('category management', () => {
  it('creates a category and normalizes whitespace', async () => {
    const app = buildTestApp();
    const category = await createCategory(app, {
      name: '  Спорт   и   игры  ',
      description: '  Матчи и турниры  ',
    });

    expect(category).toEqual({
      id: '1',
      name: 'Спорт и игры',
      description: 'Матчи и турниры',
      archived: false,
    });
    await app.close();
  });

  it('rejects a duplicate name ignoring case and extra spaces', async () => {
    const app = buildTestApp();
    await createCategory(app, { name: 'Спорт' });

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/admin/categories',
      payload: { name: '  сПОРТ  ' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: 'CATEGORY_EXISTS' });

    const second = await createCategory(app, { name: 'Кино' });
    expect(second.id).toBe('2');
    await app.close();
  });

  it('renames a category, changes and clears its description', async () => {
    const app = buildTestApp();
    const category = await createCategory(app, {
      name: 'Спорт',
      description: 'Описание',
    });

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/admin/categories/${category.id}`,
      payload: { name: '  Киберспорт ', description: null },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toEqual({
      id: category.id,
      name: 'Киберспорт',
      description: null,
      archived: false,
    });

    const empty = await app.inject({
      method: 'PATCH',
      url: `/api/admin/categories/${category.id}`,
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
    await app.close();
  });

  it('archives and restores a category while keeping names unique', async () => {
    const app = buildTestApp();
    const category = await createCategory(app, { name: 'Спорт' });

    const archived = await app.inject({
      method: 'POST',
      url: `/api/admin/categories/${category.id}/archive`,
      payload: { reason: 'Категория временно не нужна' },
    });
    expect(archived.statusCode).toBe(200);
    expect(archived.json()).toMatchObject({ archived: true });

    const publicList = await app.inject({
      method: 'GET',
      url: '/api/categories',
    });
    expect(publicList.json()).toEqual({ items: [] });

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/admin/categories',
      payload: { name: 'спорт' },
    });
    expect(duplicate.statusCode).toBe(409);

    const repeated = await app.inject({
      method: 'POST',
      url: `/api/admin/categories/${category.id}/archive`,
      payload: { reason: 'Повторная архивация' },
    });
    expect(repeated.statusCode).toBe(200);

    const restored = await app.inject({
      method: 'POST',
      url: `/api/admin/categories/${category.id}/restore`,
      payload: { reason: 'Снова нужна' },
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ archived: false });

    const active = await app.inject({ method: 'GET', url: '/api/categories' });
    expect(active.json()).toMatchObject({
      items: [{ id: category.id, name: 'Спорт', archived: false }],
    });
    await app.close();
  });

  it('requires a reason for archive and restore', async () => {
    const app = buildTestApp();
    const category = await createCategory(app, { name: 'Спорт' });

    for (const action of ['archive', 'restore']) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/admin/categories/${category.id}/${action}`,
        payload: { reason: '   ' },
      });
      expect(response.statusCode).toBe(400);
    }
    await app.close();
  });

  it('keeps archived categories with published events in the public list', async () => {
    const store = createInMemoryCategoriesStore();
    const categories = createCategoriesService(store, {
      hasEvents: () => false,
      hasPublishedEvents: (categoryId) => categoryId === '1',
    });
    const app = buildApp({ access: adminAccess, categories });
    const category = await createCategory(app, { name: 'Архив' });

    await app.inject({
      method: 'POST',
      url: `/api/admin/categories/${category.id}/archive`,
      payload: { reason: 'Скрыть из фильтров' },
    });

    const publicList = await app.inject({
      method: 'GET',
      url: '/api/categories',
    });
    expect(publicList.json()).toMatchObject({
      items: [{ id: '1', name: 'Архив', archived: true }],
    });
    await app.close();
  });

  it('deletes an unused category and rejects a category with events', async () => {
    const store = createInMemoryCategoriesStore();
    const categories = createCategoriesService(store, {
      hasEvents: (categoryId) => categoryId === '2',
      hasPublishedEvents: () => false,
    });
    const app = buildApp({ access: adminAccess, categories });
    const unused = await createCategory(app, { name: 'Пустая' });
    const linked = await createCategory(app, { name: 'С событием' });

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/admin/categories/${unused.id}`,
    });
    expect(deleted.statusCode).toBe(204);

    const blocked = await app.inject({
      method: 'DELETE',
      url: `/api/admin/categories/${linked.id}`,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ error: 'CATEGORY_HAS_EVENTS' });

    const list = await app.inject({
      method: 'GET',
      url: '/api/admin/categories',
    });
    expect(list.json()).toMatchObject({
      items: [{ id: linked.id, name: 'С событием' }],
    });
    await app.close();
  });

  it('sorts categories by normalized name and then by id', async () => {
    const app = buildTestApp();
    await createCategory(app, { name: 'банан' });
    await createCategory(app, { name: 'Апельсин' });
    await createCategory(app, { name: 'Яблоко' });

    const response = await app.inject({
      method: 'GET',
      url: '/api/admin/categories',
    });
    expect(
      (response.json() as { items: { name: string }[] }).items.map(
        (category) => category.name,
      ),
    ).toEqual(['Апельсин', 'банан', 'Яблоко']);
    await app.close();
  });

  it('returns 404 for an unknown category and 400 for invalid input', async () => {
    const app = buildTestApp();

    const unknown = await app.inject({
      method: 'PATCH',
      url: '/api/admin/categories/999',
      payload: { name: 'Нет такой' },
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: 'CATEGORY_NOT_FOUND' });

    const invalidId = await app.inject({
      method: 'DELETE',
      url: '/api/admin/categories/not-a-number',
    });
    expect(invalidId.statusCode).toBe(404);

    for (const payload of [
      { name: '   ' },
      { name: 'Спорт', extra: true },
      { name: 42 },
      { name: 'Спорт', description: 42 },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/admin/categories',
        payload,
      });
      expect(response.statusCode).toBe(400);
    }
    await app.close();
  });

  it('forbids category management without the admin role', async () => {
    const app = buildTestApp(forbiddenAccess);

    const list = await app.inject({
      method: 'GET',
      url: '/api/admin/categories',
    });
    expect(list.statusCode).toBe(403);

    const create = await app.inject({
      method: 'POST',
      url: '/api/admin/categories',
      payload: { name: 'Спорт' },
    });
    expect(create.statusCode).toBe(403);

    const publicList = await app.inject({
      method: 'GET',
      url: '/api/categories',
    });
    expect(publicList.statusCode).toBe(200);
    await app.close();
  });
});
