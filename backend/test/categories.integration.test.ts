import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { app, cleanupTestData, createActor } from './harness.js';

describe.runIf(process.env.EVENTS_INTEGRATION === '1')(
  'categories on migrated database',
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
  },
);
