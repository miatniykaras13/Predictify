import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { app, cleanupTestData, createActor } from './harness.js';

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
      expect(duplicate.json().error).toBe('CATEGORY_EXISTS');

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
        (await app.inject({ method: 'GET', url: '/api/categories' })).json(),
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
        where: { targetType: 'event', action: 'draft.deleted' },
      });
      expect(audit.some((entry) => entry.reason === 'category_archived')).toBe(
        true,
      );
    });

    it('filters public events, hides drafts and returns card details', async () => {
      const admin = await createActor();
      const tag = randomUUID().slice(0, 6);
      const cat = await prisma.category.create({
        data: { name: `Каталог ${tag}`, normalizedName: `каталог ${tag}` },
      });
      const other = await prisma.category.create({
        data: { name: `Другое ${tag}`, normalizedName: `другое ${tag}` },
      });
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

      const managedDrafts = await app.inject({
        method: 'GET',
        url: '/api/events?scope=managed&status=draft&limit=1',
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
          .some((entry: { id: number }) => entry.id === cat.id),
      ).toBe(true);
    });
  },
);
