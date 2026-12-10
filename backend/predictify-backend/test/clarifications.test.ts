import { describe, expect, it, vi } from 'vitest';
import type { AccessControl, Actor } from '../src/access/access.js';
import type { EventRecord } from '../src/events/model.js';
import { createInMemoryEventsStore } from '../src/events/store.js';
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

const now = new Date('2026-01-10T12:00:00.000Z');

function event(
  overrides: Partial<EventRecord> & {
    id: string;
    status: EventRecord['status'];
    authorId: string;
  },
): EventRecord {
  const { status, ...rest } = overrides;
  return {
    categoryId: '1',
    question: 'Победит ли команда А в матче?',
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
  const events = createInMemoryEventsStore([
    event({ id: '2', status: 'open', authorId: moderator.userId }),
    event({ id: '3', status: 'completed', authorId: moderator.userId }),
    event({ id: '4', status: 'draft', authorId: moderator.userId }),
    event({ id: '5', status: 'open', authorId: otherModerator.userId }),
  ]);
  const app = buildApp({ access, events, now: () => now });

  return {
    app,
    now,
    events,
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

async function amend(
  harness: Harness,
  eventId: string,
  payload: Record<string, unknown>,
) {
  return harness.app.inject({
    method: 'POST',
    url: `/api/moderation/events/${eventId}/clarifications`,
    payload,
  });
}

describe('published event clarifications', () => {
  it('fixes a typo in the question and records before/after values', async () => {
    const harness = createHarness();
    await harness.createCategory('Спорт');

    const response = await amend(harness, '2', {
      question: '  Кто   победит в матче? ',
      reason: 'Исправлена опечатка',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: '2',
      question: 'Кто победит в матче?',
    });

    const publicCard = await harness.app.inject({
      method: 'GET',
      url: '/api/events/2',
    });
    expect(publicCard.json()).toMatchObject({
      question: 'Кто победит в матче?',
    });

    harness.as(admin);
    const history = await harness.app.inject({
      method: 'GET',
      url: '/api/moderation/events/2/history',
    });
    expect(history.json()).toMatchObject({
      items: [
        {
          action: 'event.question_corrected',
          actorId: moderator.userId,
          reason: 'Исправлена опечатка',
          beforeValues: { question: 'Победит ли команда А в матче?' },
          afterValues: { question: 'Кто победит в матче?' },
        },
      ],
    });
    await harness.app.close();
  });

  it('adds, replaces and clears a clarification', async () => {
    const harness = createHarness();
    await harness.createCategory('Спорт');

    const added = await amend(harness, '2', {
      clarification: 'Учитывается основное время.',
      reason: 'Пояснение условий',
    });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toMatchObject({
      clarification: 'Учитывается основное время.',
    });

    const replaced = await amend(harness, '2', {
      clarification: 'Учитывается основное и дополнительное время.',
      reason: 'Уточнение',
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toMatchObject({
      clarification: 'Учитывается основное и дополнительное время.',
    });

    const cleared = await amend(harness, '2', {
      clarification: null,
      reason: 'Уточнение больше не нужно',
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toMatchObject({ clarification: null });
    await harness.app.close();
  });

  it('moves the expected result only forward and only while open', async () => {
    const harness = createHarness();
    await harness.createCategory('Спорт');

    const moved = await amend(harness, '2', {
      expectedResultAt: '2026-02-01T12:00:00Z',
      reason: 'Перенос матча',
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({
      expectedResultAt: '2026-02-01T12:00:00.000Z',
      predictionsCloseAt: '2026-01-20T12:00:00.000Z',
    });

    const past = await amend(harness, '2', {
      expectedResultAt: '2026-01-05T12:00:00Z',
      reason: 'В прошлом',
    });
    expect(past.statusCode).toBe(400);

    const beforeDeadline = await amend(harness, '2', {
      expectedResultAt: '2026-01-19T12:00:00Z',
      reason: 'Раньше дедлайна',
    });
    expect(beforeDeadline.statusCode).toBe(400);

    const completed = await amend(harness, '3', {
      expectedResultAt: '2026-02-01T12:00:00Z',
      reason: 'Завершено',
    });
    expect(completed.statusCode).toBe(409);
    expect(completed.json()).toMatchObject({ error: 'EVENT_NOT_OPEN' });
    await harness.app.close();
  });

  it('rejects protected fields and invalid clarification requests', async () => {
    const harness = createHarness();
    await harness.createCategory('Спорт');

    for (const payload of [
      { categoryId: '2', reason: 'Смена категории' },
      { outcomes: [{ label: 'Да' }], reason: 'Смена исходов' },
      { predictionsCloseAt: '2026-03-01T12:00:00Z', reason: 'Дедлайн' },
      { resolutionCriteria: 'Новые критерии', reason: 'Критерии' },
      { resolutionSource: 'https://example.test/new', reason: 'Источник' },
      { status: 'completed', reason: 'Статус' },
    ]) {
      const response = await amend(harness, '2', payload);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: 'PROTECTED_FIELD' });
    }

    for (const payload of [
      { reason: 'Нет изменения' },
      {
        question: 'Новый вопрос',
        clarification: 'Новое уточнение',
        reason: 'Два поля',
      },
      { question: '', reason: 'Пустой вопрос' },
      { clarification: 'Без причины' },
      { question: 'Вопрос', reason: '   ' },
    ]) {
      const response = await amend(harness, '2', payload);
      expect(response.statusCode).toBe(400);
    }

    const draft = await amend(harness, '4', {
      clarification: 'Черновик',
      reason: 'Нельзя',
    });
    expect(draft.statusCode).toBe(409);
    expect(draft.json()).toMatchObject({ error: 'EVENT_NOT_PUBLISHED' });
    await harness.app.close();
  });

  it('adds, replaces and removes the image with an audit trail', async () => {
    const harness = createHarness();
    await harness.createCategory('Спорт');

    const added = await harness.app.inject({
      method: 'PUT',
      url: '/api/moderation/events/2/image',
      payload: {
        imageUrl: 'https://cdn.example.test/a.png',
        reason: 'Обложка',
      },
    });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toEqual({
      imageUrl: 'https://cdn.example.test/a.png',
    });

    const replaced = await harness.app.inject({
      method: 'PUT',
      url: '/api/moderation/events/2/image',
      payload: {
        imageUrl: 'https://cdn.example.test/b.webp',
        reason: 'Новая обложка',
      },
    });
    expect(replaced.statusCode).toBe(200);
    expect(replaced.json()).toEqual({
      imageUrl: 'https://cdn.example.test/b.webp',
    });

    const invalid = await harness.app.inject({
      method: 'PUT',
      url: '/api/moderation/events/2/image',
      payload: { imageUrl: 'javascript:alert(1)', reason: 'Плохая ссылка' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: 'INVALID_IMAGE_URL' });

    const removed = await harness.app.inject({
      method: 'POST',
      url: '/api/moderation/events/2/image/remove',
      payload: { reason: 'Убрали обложку' },
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ imageUrl: null });

    const again = await harness.app.inject({
      method: 'POST',
      url: '/api/moderation/events/2/image/remove',
      payload: { reason: 'Уже удалено' },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: 'IMAGE_NOT_SET' });

    const draft = await harness.app.inject({
      method: 'PUT',
      url: '/api/moderation/events/4/image',
      payload: {
        imageUrl: 'https://cdn.example.test/draft.png',
        reason: 'Черновик',
      },
    });
    expect(draft.statusCode).toBe(409);

    harness.as(admin);
    const history = await harness.app.inject({
      method: 'GET',
      url: '/api/moderation/events/2/history',
    });
    expect(history.json()).toMatchObject({
      items: [
        {
          action: 'event.image_updated',
          beforeValues: { imageUrl: null },
          afterValues: { imageUrl: 'https://cdn.example.test/a.png' },
        },
        {
          action: 'event.image_updated',
          beforeValues: { imageUrl: 'https://cdn.example.test/a.png' },
          afterValues: { imageUrl: 'https://cdn.example.test/b.webp' },
        },
        {
          action: 'event.image_removed',
          beforeValues: { imageUrl: 'https://cdn.example.test/b.webp' },
          afterValues: { imageUrl: null },
        },
      ],
    });
    await harness.app.close();
  });

  it('limits amendments to the author and administrators', async () => {
    const harness = createHarness();
    await harness.createCategory('Спорт');

    harness.as(otherModerator);
    const foreign = await amend(harness, '2', {
      clarification: 'Чужое событие',
      reason: 'Нельзя',
    });
    expect(foreign.statusCode).toBe(404);

    harness.as(admin);
    const adminEdit = await amend(harness, '2', {
      clarification: 'Правка администратора',
      reason: 'Проверка',
    });
    expect(adminEdit.statusCode).toBe(200);

    harness.as(regularUser);
    const forbidden = await amend(harness, '2', {
      clarification: 'Пользователь',
      reason: 'Нельзя',
    });
    expect(forbidden.statusCode).toBe(403);

    harness.as(moderator);
    const missing = await amend(harness, '999', {
      clarification: 'Нет события',
      reason: 'Нельзя',
    });
    expect(missing.statusCode).toBe(404);
    await harness.app.close();
  });
});
