import { describe, expect, it, vi } from 'vitest';
import type { AccessControl } from '../src/access/access.js';
import { createCategoriesService } from '../src/categories/service.js';
import { createInMemoryCategoriesStore } from '../src/categories/store.js';
import { createEventCatalog } from '../src/events/catalog.js';
import type { EventRecord, EventStatus } from '../src/events/model.js';
import {
  createInMemoryEventsStore,
  type EventsStore,
} from '../src/events/store.js';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgresql://localhost/predictify';
  process.env.AUTH_ACCESS_TOKEN_SECRET = 'cb'.repeat(32);
  process.env.AUTH_APP_ORIGIN = 'http://127.0.0.1:5173';
});

const { buildApp } = await import('../src/app.js');

const adminAccess: AccessControl = {
  requireAdmin: async () => ({ userId: '1', role: 'admin' }),
  requireModerator: async () => ({ userId: '1', role: 'admin' }),
};

const now = new Date('2026-01-10T12:00:00.000Z');

function event(
  overrides: Partial<EventRecord> & {
    id: string;
    categoryId: string;
    question: string;
    status: EventStatus;
  },
): EventRecord {
  const { status, ...rest } = overrides;
  return {
    authorId: '1',
    clarification: null,
    predictionsCloseAt: new Date('2026-01-20T12:00:00.000Z'),
    expectedResultAt: new Date('2026-01-22T12:00:00.000Z'),
    resolutionCriteria: 'Официальный протокол матча',
    resolutionSource: 'https://example.test/source',
    imageUrl: null,
    createdAt: now,
    updatedAt: now,
    publishedAt: status === 'draft' ? null : now,
    closedAt: status === 'draft' || status === 'open' ? null : now,
    outcomes: [
      { id: '1', label: 'Да' },
      { id: '2', label: 'Нет' },
    ],
    result: null,
    ...rest,
    status,
  };
}

function seedEvents(): EventsStore {
  return createInMemoryEventsStore([
    event({
      id: '1',
      categoryId: '1',
      question: 'Победит ли команда А в матче?',
      status: 'open',
      publishedAt: new Date('2026-01-05T08:00:00.000Z'),
      clarification: 'Учитывается основное время.',
    }),
    event({
      id: '2',
      categoryId: '2',
      question: 'Соберёт ли фильм кассу?',
      status: 'completed',
      publishedAt: new Date('2026-01-06T08:00:00.000Z'),
      result: {
        outcomeId: '2',
        reason: 'Касса превысила планку',
        source: 'https://example.test/box-office',
        confirmedAt: new Date('2026-01-09T08:00:00.000Z'),
      },
    }),
    event({
      id: '3',
      categoryId: '1',
      question: 'Черновик, который нельзя показывать',
      status: 'draft',
      publishedAt: null,
    }),
    event({
      id: '4',
      categoryId: '2',
      question: 'Отменённое событие',
      status: 'cancelled',
      publishedAt: new Date('2026-01-04T08:00:00.000Z'),
    }),
    event({
      id: '5',
      categoryId: '1',
      question: 'Ещё один матч',
      status: 'open',
      publishedAt: new Date('2026-01-05T08:00:00.000Z'),
    }),
  ]);
}

function buildCatalogApp() {
  const app = buildApp({
    access: adminAccess,
    events: seedEvents(),
    now: () => now,
  });
  return app;
}

type TestApp = Awaited<ReturnType<typeof buildApp>>;

async function createCategory(app: TestApp, name: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/admin/categories',
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string };
}

async function buildSeededApp() {
  const app = buildCatalogApp();
  await createCategory(app, 'Спорт');
  await createCategory(app, 'Кино');
  return app;
}

function list(app: TestApp, query = '') {
  return app.inject({ method: 'GET', url: `/api/events${query}` });
}

describe('public event catalog', () => {
  it('lists only published events newest first with id tie-breakers', async () => {
    const app = await buildSeededApp();
    const response = await list(app);

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      items: { id: string; status: string }[];
    };
    expect(body.items.map((item) => item.id)).toEqual(['2', '5', '1', '4']);
    expect(body.items.every((item) => item.status !== 'draft')).toBe(true);
    await app.close();
  });

  it('filters by question, category and public state', async () => {
    const app = await buildSeededApp();

    const search = await list(app, '?query=МАТЧ');
    expect(
      (search.json() as { items: { id: string }[] }).items.map(
        (item) => item.id,
      ),
    ).toEqual(['5', '1']);

    const byCategory = await list(app, '?categoryId=2');
    expect(
      (byCategory.json() as { items: { id: string }[] }).items.map(
        (item) => item.id,
      ),
    ).toEqual(['2', '4']);

    const byStatus = await list(app, '?status=open');
    expect(
      (byStatus.json() as { items: { id: string }[] }).items.map(
        (item) => item.id,
      ),
    ).toEqual(['5', '1']);

    const empty = await list(app, '?query=нет-такого-события');
    expect(empty.json()).toEqual({ items: [] });

    const unknownCategory = await list(app, '?categoryId=999');
    expect(unknownCategory.json()).toEqual({ items: [] });

    await app.close();
  });

  it('pages through results with limit and offset', async () => {
    const app = await buildSeededApp();

    const firstPage = await list(app, '?limit=2');
    expect(
      (firstPage.json() as { items: { id: string }[] }).items.map(
        (item) => item.id,
      ),
    ).toEqual(['2', '5']);

    const secondPage = await list(app, '?limit=2&offset=2');
    expect(
      (secondPage.json() as { items: { id: string }[] }).items.map(
        (item) => item.id,
      ),
    ).toEqual(['1', '4']);

    const beyond = await list(app, '?offset=50');
    expect(beyond.json()).toEqual({ items: [] });

    await app.close();
  });

  it('rejects invalid query parameters', async () => {
    const app = await buildSeededApp();

    for (const query of [
      '?limit=0',
      '?limit=101',
      '?limit=abc',
      '?offset=-1',
      '?offset=1.5',
      '?status=draft',
      '?status=unknown',
      '?categoryId=abc',
      '?query=a&query=b',
    ]) {
      const response = await list(app, query);
      expect(response.statusCode, query).toBe(400);
      expect(response.json()).toMatchObject({ error: 'INVALID_QUERY' });
    }

    await app.close();
  });

  it('returns event details with outcomes, conditions and acceptingPredictions', async () => {
    const app = await buildSeededApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/events/1',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      id: '1',
      category: { id: '1', name: 'Спорт' },
      question: 'Победит ли команда А в матче?',
      status: 'open',
      publishedAt: '2026-01-05T08:00:00.000Z',
      predictionsCloseAt: '2026-01-20T12:00:00.000Z',
      expectedResultAt: '2026-01-22T12:00:00.000Z',
      acceptingPredictions: true,
      imageUrl: null,
      clarification: 'Учитывается основное время.',
      resolutionCriteria: 'Официальный протокол матча',
      resolutionSource: 'https://example.test/source',
      closedAt: null,
      outcomes: [
        { id: '1', label: 'Да', odds: null },
        { id: '2', label: 'Нет', odds: null },
      ],
      result: null,
    });
    await app.close();
  });

  it('returns the confirmed result in details', async () => {
    const app = await buildSeededApp();
    const response = await app.inject({
      method: 'GET',
      url: '/api/events/2',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'completed',
      acceptingPredictions: false,
      result: {
        outcomeId: '2',
        reason: 'Касса превысила планку',
        source: 'https://example.test/box-office',
        confirmedAt: '2026-01-09T08:00:00.000Z',
      },
    });
    await app.close();
  });

  it('reads odds through the predictions integration point', async () => {
    const categories = createCategoriesService(createInMemoryCategoriesStore());
    categories.create({ name: 'Спорт' });
    categories.create({ name: 'Кино' });
    const events = seedEvents();
    const catalog = createEventCatalog({
      events,
      categories,
      now: () => now,
      currentOdds: ({ outcomeId, status }) =>
        status === 'open' && outcomeId === '1' ? 1.85 : null,
    });
    const app = buildApp({
      access: adminAccess,
      events,
      categories,
      catalog,
      now: () => now,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/events/1',
    });

    expect(
      (response.json() as { outcomes: { odds: number | null }[] }).outcomes,
    ).toEqual([
      { id: '1', label: 'Да', odds: 1.85 },
      { id: '2', label: 'Нет', odds: null },
    ]);
    await app.close();
  });

  it('hides drafts behind 404 and rejects unknown ids', async () => {
    const app = await buildSeededApp();

    const draft = await app.inject({
      method: 'GET',
      url: '/api/events/3',
    });
    expect(draft.statusCode).toBe(404);
    expect(draft.json()).toMatchObject({ error: 'EVENT_NOT_FOUND' });

    for (const id of ['999', 'not-a-number', '0']) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/events/${id}`,
      });
      expect(response.statusCode, id).toBe(404);
    }

    await app.close();
  });

  it('keeps archived categories visible while they have published events', async () => {
    const events = seedEvents();
    const app = buildApp({ access: adminAccess, events, now: () => now });
    const category = await createCategory(app, 'Архивная');

    events.insert(
      event({
        id: '6',
        categoryId: category.id,
        question: 'Опубликованное событие архивной категории',
        status: 'open',
        publishedAt: new Date('2026-01-07T08:00:00.000Z'),
      }),
    );

    const archived = await app.inject({
      method: 'POST',
      url: `/api/admin/categories/${category.id}/archive`,
      payload: { reason: 'Больше не создаём события' },
    });
    expect(archived.statusCode).toBe(200);

    const publicCategories = await app.inject({
      method: 'GET',
      url: '/api/categories',
    });
    expect(
      (publicCategories.json() as { items: { id: string }[] }).items.map(
        (item) => item.id,
      ),
    ).toContain(category.id);

    const details = await app.inject({
      method: 'GET',
      url: '/api/events/6',
    });
    expect(details.statusCode).toBe(200);

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/admin/categories/${category.id}`,
    });
    expect(deleted.statusCode).toBe(409);

    await app.close();
  });
});
