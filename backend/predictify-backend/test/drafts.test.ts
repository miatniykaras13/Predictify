import { describe, expect, it, vi } from 'vitest';
import type { AccessControl, Actor } from '../src/access/access.js';
import { HttpError } from '../src/http/errors.js';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://localhost/predictify';
  process.env.AUTH_ACCESS_TOKEN_SECRET = 'cc'.repeat(32);
  process.env.AUTH_APP_ORIGIN = 'http://127.0.0.1:5173';
});

const { buildApp } = await import('../src/app.js');

const moderator: Actor = { userId: '10', role: 'moderator' };
const otherModerator: Actor = { userId: '11', role: 'moderator' };
const admin: Actor = { userId: '1', role: 'admin' };
const regularUser: Actor = { userId: '20', role: 'user' };

function createHarness() {
  let actor: Actor = moderator;
  const access: AccessControl = {
    requireAdmin: async () => {
      if (actor.role !== 'admin') {
        throw new HttpError(403, 'FORBIDDEN', 'Administrator role required');
      }
      return actor;
    },
    requireModerator: async () => {
      if (actor.role !== 'moderator' && actor.role !== 'admin') {
        throw new HttpError(403, 'FORBIDDEN', 'Moderator role required');
      }
      return actor;
    },
  };
  const now = new Date('2026-01-10T12:00:00.000Z');
  const app = buildApp({ access, now: () => now });

  return {
    app,
    now,
    as(next: Actor) {
      actor = next;
    },
    async createCategory(name: string) {
      actor = admin;
      const response = await app.inject({
        method: 'POST',
        url: '/api/admin/categories',
        payload: { name },
      });
      expect(response.statusCode).toBe(201);
      actor = moderator;
      return response.json() as { id: string };
    },
  };
}

type Harness = ReturnType<typeof createHarness>;

const validPayload = {
  question: '  Кто   победит в матче? ',
  predictionsCloseAt: '2026-02-01T12:00:00Z',
  expectedResultAt: '2026-02-02T12:00:00Z',
  resolutionCriteria: ' Официальный протокол ',
  resolutionSource: 'https://example.test/protocol',
  outcomes: [{ label: ' Да ' }, { label: 'Нет' }],
};

async function createDraft(
  harness: Harness,
  categoryId: string,
  extra: Record<string, unknown> = {},
) {
  harness.as(moderator);
  const response = await harness.app.inject({
    method: 'POST',
    url: '/api/moderation/drafts',
    payload: { categoryId, ...extra },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as {
    id: string;
    categoryId: string;
    authorId: string;
    status: string;
    question: string | null;
    outcomes: { id: string; label: string }[];
    imageUrl: string | null;
  };
}

describe('moderation drafts and publication', () => {
  it('creates an empty draft owned by the moderator', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');

    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/moderation/drafts',
      payload: { categoryId: category.id },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      id: '1',
      categoryId: category.id,
      authorId: moderator.userId,
      status: 'draft',
      question: null,
      clarification: null,
      predictionsCloseAt: null,
      expectedResultAt: null,
      resolutionCriteria: null,
      resolutionSource: null,
      outcomes: [],
      imageUrl: null,
      updatedAt: harness.now.toISOString(),
    });
    await harness.app.close();
  });

  it('normalizes fields and replaces outcomes entirely', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const draft = await createDraft(harness, category.id);

    const patched = await harness.app.inject({
      method: 'PATCH',
      url: `/api/moderation/drafts/${draft.id}`,
      payload: {
        question: '  Кто   победит? ',
        outcomes: [{ label: ' Команда  А ' }, { label: 'Команда Б' }],
      },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({
      question: 'Кто победит?',
      outcomes: [
        { id: '1', label: 'Команда А' },
        { id: '2', label: 'Команда Б' },
      ],
    });

    const replaced = await harness.app.inject({
      method: 'PATCH',
      url: `/api/moderation/drafts/${draft.id}`,
      payload: { outcomes: [{ label: 'Ничья' }] },
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toMatchObject({
      outcomes: [{ id: '1', label: 'Ничья' }],
    });
    await harness.app.close();
  });

  it('validates draft input and category state', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const archived = await harness.createCategory('Архив');

    harness.as(admin);
    const archive = await harness.app.inject({
      method: 'POST',
      url: `/api/admin/categories/${archived.id}/archive`,
      payload: { reason: 'Не нужна' },
    });
    expect(archive.statusCode).toBe(200);

    harness.as(moderator);
    for (const payload of [
      {},
      { categoryId: category.id, unknown: true },
      { categoryId: category.id, question: 42 },
      { categoryId: category.id, predictionsCloseAt: '2026-02-01T12:00:00' },
      { categoryId: category.id, imageUrl: 'javascript:alert(1)' },
      {
        categoryId: category.id,
        outcomes: [{ label: 'Да' }, { label: ' дА ' }],
      },
    ]) {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/moderation/drafts',
        payload,
      });
      expect(response.statusCode).toBe(400);
    }

    const missing = await harness.app.inject({
      method: 'POST',
      url: '/api/moderation/drafts',
      payload: { categoryId: '999' },
    });
    expect(missing.statusCode).toBe(404);

    const archivedCategory = await harness.app.inject({
      method: 'POST',
      url: '/api/moderation/drafts',
      payload: { categoryId: archived.id },
    });
    expect(archivedCategory.statusCode).toBe(409);
    expect(archivedCategory.json()).toMatchObject({
      error: 'CATEGORY_ARCHIVED',
    });
    await harness.app.close();
  });

  it('stores a validated image URL', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const draft = await createDraft(harness, category.id, {
      imageUrl: 'https://cdn.example.test/event.webp',
    });
    expect(draft.imageUrl).toBe('https://cdn.example.test/event.webp');
    await harness.app.close();
  });

  it('hides drafts from other moderators and shows them to admins', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const draft = await createDraft(harness, category.id);

    harness.as(otherModerator);
    const foreign = await harness.app.inject({
      method: 'GET',
      url: `/api/moderation/drafts/${draft.id}`,
    });
    expect(foreign.statusCode).toBe(404);

    const list = await harness.app.inject({
      method: 'GET',
      url: '/api/moderation/drafts',
    });
    expect(list.json()).toEqual({ items: [] });

    harness.as(admin);
    const asAdmin = await harness.app.inject({
      method: 'GET',
      url: '/api/moderation/drafts',
    });
    expect(asAdmin.json()).toMatchObject({
      items: [{ id: draft.id, authorId: moderator.userId }],
    });
    await harness.app.close();
  });

  it('deletes only an accessible draft', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const draft = await createDraft(harness, category.id);

    harness.as(otherModerator);
    const foreign = await harness.app.inject({
      method: 'DELETE',
      url: `/api/moderation/drafts/${draft.id}`,
    });
    expect(foreign.statusCode).toBe(404);

    harness.as(moderator);
    const deleted = await harness.app.inject({
      method: 'DELETE',
      url: `/api/moderation/drafts/${draft.id}`,
    });
    expect(deleted.statusCode).toBe(204);

    const list = await harness.app.inject({
      method: 'GET',
      url: '/api/moderation/drafts',
    });
    expect(list.json()).toEqual({ items: [] });
    await harness.app.close();
  });

  it('blocks publication until every required field is valid', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');

    const cases: Record<string, unknown>[] = [
      {},
      { question: 'Вопрос', outcomes: [{ label: 'Да' }] },
      {
        ...validPayload,
        predictionsCloseAt: '2026-01-01T12:00:00Z',
      },
      {
        ...validPayload,
        expectedResultAt: '2026-01-31T12:00:00Z',
      },
      { ...validPayload, resolutionCriteria: null },
      { ...validPayload, resolutionSource: null },
    ];

    for (const fields of cases) {
      const draft = await createDraft(harness, category.id, fields);
      const publish = await harness.app.inject({
        method: 'POST',
        url: `/api/moderation/drafts/${draft.id}/publish`,
      });
      expect(publish.statusCode).toBe(400);
      expect(publish.json()).toMatchObject({ error: 'DRAFT_NOT_READY' });
    }
    await harness.app.close();
  });

  it('publishes a complete draft and exposes it in the public catalog', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const draft = await createDraft(harness, category.id, validPayload);

    const hidden = await harness.app.inject({
      method: 'GET',
      url: `/api/events/${draft.id}`,
    });
    expect(hidden.statusCode).toBe(404);

    const publish = await harness.app.inject({
      method: 'POST',
      url: `/api/moderation/drafts/${draft.id}/publish`,
    });
    expect(publish.statusCode).toBe(200);
    expect(publish.json()).toEqual({
      id: draft.id,
      category: { id: category.id, name: 'Спорт' },
      question: 'Кто победит в матче?',
      status: 'open',
      publishedAt: harness.now.toISOString(),
      predictionsCloseAt: '2026-02-01T12:00:00.000Z',
      expectedResultAt: '2026-02-02T12:00:00.000Z',
      acceptingPredictions: true,
      imageUrl: null,
      clarification: null,
      resolutionCriteria: 'Официальный протокол',
      resolutionSource: 'https://example.test/protocol',
      closedAt: null,
      outcomes: [
        { id: '1', label: 'Да', odds: null },
        { id: '2', label: 'Нет', odds: null },
      ],
      result: null,
    });

    const publicCard = await harness.app.inject({
      method: 'GET',
      url: `/api/events/${draft.id}`,
    });
    expect(publicCard.statusCode).toBe(200);

    const catalog = await harness.app.inject({
      method: 'GET',
      url: '/api/events',
    });
    expect(
      (catalog.json() as { items: { id: string }[] }).items.map(
        (item) => item.id,
      ),
    ).toEqual([draft.id]);

    const drafts = await harness.app.inject({
      method: 'GET',
      url: '/api/moderation/drafts',
    });
    expect(drafts.json()).toEqual({ items: [] });

    const secondPublish = await harness.app.inject({
      method: 'POST',
      url: `/api/moderation/drafts/${draft.id}/publish`,
    });
    expect(secondPublish.statusCode).toBe(409);
    expect(secondPublish.json()).toMatchObject({
      error: 'DRAFT_ALREADY_PUBLISHED',
    });
    await harness.app.close();
  });

  it('refuses to publish when the category is archived', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const draft = await createDraft(harness, category.id, validPayload);

    harness.as(admin);
    await harness.app.inject({
      method: 'POST',
      url: `/api/admin/categories/${category.id}/archive`,
      payload: { reason: 'Категория закрыта' },
    });

    harness.as(moderator);
    const publish = await harness.app.inject({
      method: 'POST',
      url: `/api/moderation/drafts/${draft.id}/publish`,
    });
    expect(publish.statusCode).toBe(409);
    expect(publish.json()).toMatchObject({ error: 'CATEGORY_ARCHIVED' });
    await harness.app.close();
  });

  it('keeps a category with a draft from being deleted', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    await createDraft(harness, category.id);

    harness.as(admin);
    const deleted = await harness.app.inject({
      method: 'DELETE',
      url: `/api/admin/categories/${category.id}`,
    });
    expect(deleted.statusCode).toBe(409);
    expect(deleted.json()).toMatchObject({ error: 'CATEGORY_HAS_EVENTS' });
    await harness.app.close();
  });

  it('records publication in the event history for the author and admin', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    const draft = await createDraft(harness, category.id, validPayload);
    await harness.app.inject({
      method: 'POST',
      url: `/api/moderation/drafts/${draft.id}/publish`,
    });

    const history = await harness.app.inject({
      method: 'GET',
      url: `/api/moderation/events/${draft.id}/history`,
    });
    expect(history.statusCode).toBe(200);
    expect(history.json()).toMatchObject({
      items: [
        {
          action: 'event.published',
          actorId: moderator.userId,
          reason: null,
          beforeValues: { status: 'draft' },
          afterValues: { status: 'open' },
        },
      ],
    });

    harness.as(otherModerator);
    const foreign = await harness.app.inject({
      method: 'GET',
      url: `/api/moderation/events/${draft.id}/history`,
    });
    expect(foreign.statusCode).toBe(404);

    harness.as(admin);
    const asAdmin = await harness.app.inject({
      method: 'GET',
      url: `/api/moderation/events/${draft.id}/history`,
    });
    expect(asAdmin.statusCode).toBe(200);
    await harness.app.close();
  });

  it('forbids drafts for regular users', async () => {
    const harness = createHarness();
    const category = await harness.createCategory('Спорт');
    harness.as(regularUser);

    for (const [method, url] of [
      ['GET', '/api/moderation/drafts'],
      ['POST', '/api/moderation/drafts'],
      ['GET', `/api/moderation/drafts/${category.id}`],
    ] as const) {
      const response = await harness.app.inject({
        method,
        url,
        ...(method === 'POST' ? { payload: { categoryId: category.id } } : {}),
      });
      expect(response.statusCode).toBe(403);
    }
    await harness.app.close();
  });
});
