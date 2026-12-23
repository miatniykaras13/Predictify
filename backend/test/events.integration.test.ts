import { client } from '../src/storage.js';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import {
  app,
  cleanupTestData,
  createActor,
  createCategory,
} from './harness.js';

describe.runIf(process.env.EVENTS_INTEGRATION === '1')(
  'categories and event catalog on migrated database',
  () => {
    afterAll(cleanupTestData);

    it('normalizes names, enforces permissions, archives and deletes', async () => {
      const admin = await createActor('admin');
      const user = await createActor('user');
      const tag = randomUUID().slice(0, 6);

      const forbidden = await app.inject({
        method: 'POST',
        url: '/api/categories',
        headers: user,
        payload: { name: 'Запрещено ' + tag },
      });
      expect(forbidden.statusCode).toBe(403);

      const created = await app.inject({
        method: 'POST',
        url: '/api/categories',
        headers: admin,
        payload: {
          name: `  Наука   и   техника ${tag}  `,
          description: 'Описание',
        },
      });
      expect(created.statusCode).toBe(201);
      const id = created.json().id as number;
      expect(created.json().name).toBe(`Наука и техника ${tag}`);

      const duplicate = await app.inject({
        method: 'POST',
        url: '/api/categories',
        headers: admin,
        payload: { name: `наука и техника   ${tag}` },
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error).toBe('CONFLICT');

      const patched = await app.inject({
        method: 'PATCH',
        url: `/api/categories/${id}`,
        headers: admin,
        payload: { description: 'Новое описание' },
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().description).toBe('Новое описание');

      const archived = await app.inject({
        method: 'PATCH',
        url: `/api/categories/${id}`,
        headers: admin,
        payload: { archived: true },
      });
      expect(archived.json().archivedAt).toBeTruthy();

      const restored = await app.inject({
        method: 'PATCH',
        url: `/api/categories/${id}`,
        headers: admin,
        payload: { archived: false },
      });
      expect(restored.json().archivedAt).toBeNull();

      expect(
        (await app.inject({ method: 'GET', url: '/api/categories' })).json()
          .items,
      ).toEqual(expect.arrayContaining([expect.objectContaining({ id })]));

      const removed = await app.inject({
        method: 'DELETE',
        url: `/api/categories/${id}`,
        headers: admin,
      });
      expect(removed.statusCode).toBe(204);
    });

    it('blocks deleting a category with events and removes its drafts on archive', async () => {
      const admin = await createActor();
      const tag = randomUUID().slice(0, 6);
      const created = await app.inject({
        method: 'POST',
        url: '/api/categories',
        headers: admin,
        payload: { name: `Архив ${tag}` },
      });
      const id = created.json().id as number;
      await prisma.event.create({
        data: {
          authorId: admin.userId,
          categoryId: id,
          question: 'Черновик',
        },
      });

      const blocked = await app.inject({
        method: 'DELETE',
        url: `/api/categories/${id}`,
        headers: admin,
      });
      expect(blocked.statusCode).toBe(409);

      const archived = await app.inject({
        method: 'PATCH',
        url: `/api/categories/${id}`,
        headers: admin,
        payload: { archived: true },
      });
      expect(archived.statusCode).toBe(200);
      expect(await prisma.event.count({ where: { categoryId: id } })).toBe(0);
      const audit = await prisma.auditLog.findMany({
        where: { targetType: 'event', action: 'draft.deleted', categoryId: id },
      });
      expect(audit[0]?.before).toMatchObject({
        question: 'Черновик',
        categoryId: id,
        status: 'draft',
        outcomes: [],
      });
      expect(audit.some((entry) => entry.reason === 'category_archived')).toBe(
        true,
      );
    });

    it('rejects a moderator without a current assignment', async () => {
      const moderator = await createActor('moderator');
      const category = await createCategory(randomUUID());
      const draft = await prisma.event.create({
        data: { authorId: moderator.userId, categoryId: category.id },
      });
      const response = await app.inject({
        method: 'GET',
        url: `/api/events/${draft.id}`,
        headers: moderator,
      });
      expect(response.statusCode).toBe(404);
      const admin = await createActor();
      await prisma.user.update({
        where: { id: admin.userId },
        data: { role: 'user' },
      });
      const denied = await app.inject({
        method: 'PATCH',
        url: `/api/categories/${category.id}`,
        headers: admin,
        payload: { archived: true },
      });
      expect(denied.statusCode).toBe(403);
      expect(
        await prisma.event.findUnique({ where: { id: draft.id } }),
      ).not.toBeNull();
    });

    it('serializes competing writes and keeps independent changes', async () => {
      const [first, second] = await Promise.all([createActor(), createActor()]);
      const name = 'Наука ' + randomUUID();
      const results = await Promise.all(
        [first, second].map((headers, index) =>
          app.inject({
            method: 'POST',
            url: '/api/categories',
            headers,
            payload: { name: index ? name.toUpperCase() : name },
          }),
        ),
      );
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
      const id = results.find((r) => r.statusCode === 201)!.json().id;
      const url = `/api/categories/${id}`;
      const writes = await Promise.all([
        app.inject({
          method: 'PATCH',
          url,
          headers: first,
          payload: { archived: true },
        }),
        app.inject({
          method: 'PATCH',
          url,
          headers: second,
          payload: { name: 'Новое ' + name },
        }),
      ]);
      expect(writes.map((r) => r.statusCode)).toEqual([200, 200]);
      const row = await prisma.category.findUniqueOrThrow({ where: { id } });
      expect(row.archivedAt).not.toBeNull();
      expect(row.name).toBe('Новое ' + name);
      await createCategory(randomUUID());
      const page = await app.inject({
        method: 'GET',
        url: '/api/categories?limit=1&offset=1',
      });
      expect(page.json().items).toHaveLength(1);
      expect(page.json().total).toBeGreaterThan(1);
    });

    it.runIf(
      process.env.EVENT_IMAGES_INTEGRATION === '1' &&
        process.env.MINIO_EVENTS_BUCKET?.startsWith('test-'),
    )(
      'streams public images and removes only archived drafts from storage',
      async () => {
        const admin = await createActor();
        const bucket = process.env.MINIO_EVENTS_BUCKET!;
        const storage = client();
        if (!(await storage.bucketExists(bucket)))
          await storage.makeBucket(bucket, 'us-east-1');
        const name = randomUUID();
        const category = await createCategory(name);
        const data = { categoryId: category.id, authorId: admin.userId };
        const published = await prisma.event.create({
          data: { ...data, status: 'open', imageKey: name },
        });
        const draft = await prisma.event.create({
          data: { ...data, imageKey: name + '-draft' },
        });
        const image = Buffer.from('fixture');
        await storage.putObject(bucket, name, image);
        await storage.putObject(bucket, name + '-draft', image);
        try {
          const path = '/api/events/' + published.id;
          const card = await app.inject({ method: 'GET', url: path });
          expect(card.json().imageUrl).toBe(
            'http://localhost:5173' + path + '/image',
          );
          const hidden = await app.inject({
            method: 'GET',
            url: '/api/events/' + draft.id + '/image',
          });
          expect(hidden.statusCode).toBe(404);
          const archived = await app.inject({
            method: 'PATCH',
            url: '/api/categories/' + category.id,
            headers: admin,
            payload: { archived: true },
          });
          expect(archived.statusCode).toBe(200);
          await expect(
            storage.statObject(bucket, name + '-draft'),
          ).rejects.toMatchObject({ code: 'NotFound' });
          const response = await app.inject({
            method: 'GET',
            url: path + '/image',
          });
          expect(response.rawPayload).toEqual(image);
        } finally {
          await storage.removeObjects(bucket, [name, name + '-draft']);
        }
      },
    );

    it('filters public events, hides drafts and returns card details', async () => {
      const admin = await createActor();
      const tag = randomUUID().slice(0, 6);
      const cat = await createCategory(`Каталог ${tag}`);
      const other = await createCategory(`Другое ${tag}`);
      const published = await prisma.event.create({
        data: {
          authorId: admin.userId,
          categoryId: cat.id,
          status: 'open',
          question: `Кто победит? ${tag}`,
          description: 'Пояснение',
          criteria: 'Критерии',
          verificationSource: 'Источник',
          publishedAt: new Date('2026-12-01T00:00:00Z'),
          closesAt: new Date('2027-01-01T00:00:00Z'),
          expectedResultAt: new Date('2027-01-02T00:00:00Z'),
          outcomes: {
            create: [
              { name: 'Да', normalizedName: 'да', position: 1 },
              { name: 'Нет', normalizedName: 'нет', position: 2 },
            ],
          },
        },
      });
      const draft = await prisma.event.create({
        data: {
          authorId: admin.userId,
          categoryId: cat.id,
          question: `Секретный черновик ${tag}`,
        },
      });

      const all = await app.inject({
        method: 'GET',
        url: `/api/events?search=${encodeURIComponent(tag)}`,
      });
      expect(all.statusCode).toBe(200);
      expect(all.json().total).toBe(1);
      expect(all.json().items[0].id).toBe(published.id);
      expect(all.json().items[0].category.name).toBe(cat.name);
      expect(all.json().items[0].imageUrl).toBeNull();

      const filtered = await app.inject({
        method: 'GET',
        url: `/api/events?search=${encodeURIComponent(tag)}&categoryId=${cat.id}&status=open`,
      });
      expect(filtered.json().total).toBe(1);

      const empty = await app.inject({
        method: 'GET',
        url: `/api/events?categoryId=${other.id}&status=open`,
      });
      expect(empty.json()).toEqual({ items: [], total: 0 });

      const draftPublic = await app.inject({
        method: 'GET',
        url: '/api/events?status=draft',
      });
      expect(draftPublic.statusCode).toBe(400);

      const notFound = await app.inject({
        method: 'GET',
        url: `/api/events/${draft.id}`,
      });
      expect(notFound.statusCode).toBe(404);

      expect(
        (await app.inject({ method: 'GET', url: '/api/events?scope=managed' }))
          .statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/events/${draft.id}/outcomes`,
          })
        ).statusCode,
      ).toBe(404);
      const choices = await app.inject({
        method: 'GET',
        url: `/api/events/${published.id}/outcomes?limit=1`,
      });
      expect(choices.json()).toMatchObject({
        total: 2,
        items: [{ name: 'Да' }],
      });
      const literal = await app.inject({
        method: 'GET',
        url: `/api/events?search=%25&categoryId=${cat.id}`,
      });
      expect(literal.json().total).toBe(0);
      const managedDrafts = await app.inject({
        method: 'GET',
        url: `/api/events?scope=managed&status=draft&categoryId=${cat.id}&limit=1`,
        headers: admin,
      });
      expect(managedDrafts.json().total).toBe(1);
      expect(managedDrafts.json().items[0].id).toBe(draft.id);
      expect(managedDrafts.json().items[0].publishedAt).toBeNull();

      const card = await app.inject({
        method: 'GET',
        url: `/api/events/${published.id}`,
      });
      expect(card.statusCode).toBe(200);
      expect(card.json().outcomes).toEqual([
        { id: expect.any(Number), name: 'Да', position: 1 },
        { id: expect.any(Number), name: 'Нет', position: 2 },
      ]);
      expect(card.json().criteria).toBe('Критерии');
      expect(card.json().verificationSource).toBe('Источник');
      expect(card.json().result).toBeNull();

      const archivedFilter = await app.inject({
        method: 'GET',
        url: '/api/categories?archived=false',
      });
      expect(
        archivedFilter
          .json()
          .items.some((entry: { id: number }) => entry.id === cat.id),
      ).toBe(true);
    });

    it('creates a forecast and replaces it without creating a duplicate', async () => {
      const user = await createActor('user');
      const category = await createCategory(randomUUID());

      const event = await prisma.event.create({
        data: {
          authorId: (await createActor()).userId,
          categoryId: category.id,
          status: 'open',
          question: 'Тестовый прогноз',
          closesAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          expectedResultAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
          outcomes: {
            create: [
              { name: 'Да', normalizedName: 'да', position: 1 },
              { name: 'Нет', normalizedName: 'нет', position: 2 },
            ],
          },
        },
        include: { outcomes: true },
      });

      const [yes, no] = event.outcomes;

if (!yes || !no) {
  throw new Error('Для теста нужны два исхода события.');
}

const url = `/api/events/${event.id}/forecast`;

      const created = await app.inject({
        method: 'PUT',
        url,
        headers: user,
        payload: { outcomeId: yes.id },
      });

      expect(created.statusCode).toBe(200);
      expect(created.json().outcome).toEqual({
        id: yes.id,
        name: 'Да',
      });

      const firstForecast = await prisma.forecast.findUniqueOrThrow({
        where: {
          userId_eventId: {
            userId: user.userId,
            eventId: event.id,
          },
        },
      });

      const replaced = await app.inject({
        method: 'PUT',
        url,
        headers: user,
        payload: { outcomeId: no.id },
      });

      expect(replaced.statusCode).toBe(200);
      expect(replaced.json().outcome).toEqual({
        id: no.id,
        name: 'Нет',
      });

      const forecasts = await prisma.forecast.findMany({
        where: {
          userId: user.userId,
          eventId: event.id,
        },
      });
      expect(forecasts).toHaveLength(1);

const savedForecast = forecasts[0];

if (!savedForecast) {
  throw new Error('Сохранённый прогноз не найден.');
}

      expect(forecasts).toHaveLength(1);
      expect(savedForecast.id).toBe(firstForecast.id);
      expect(savedForecast.outcomeId).toBe(no.id);
      expect(savedForecast.createdAt).toEqual(firstForecast.createdAt);

      const mine = await app.inject({
        method: 'GET',
        url,
        headers: user,
      });

      expect(mine.statusCode).toBe(200);
      expect(mine.json().outcome).toEqual({
        id: no.id,
        name: 'Нет',
      });
    });

  },
);
