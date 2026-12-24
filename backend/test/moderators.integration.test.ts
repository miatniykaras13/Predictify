import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import {
  app,
  cleanupTestData,
  createActor,
  createCategory,
} from './harness.js';

describe.runIf(process.env.AUTH_INTEGRATION === '1')(
  'moderator permissions',
  () => {
    afterAll(cleanupTestData);
    it('limits administration and returns only management fields', async () => {
      const admin = await createActor(),
        user = await createActor('user'),
        mod = await createActor('moderator');
      const url = '/api/users';
      const path = url + '/' + user.userId;
      expect((await app.inject({ url })).statusCode).toBe(401);
      for (const headers of [user, mod]) {
        expect((await app.inject({ url, headers })).statusCode).toBe(403);
        expect(
          (
            await app.inject({
              url: path + '/role',
              method: 'PATCH',
              headers,
              payload: { role: 'moderator' },
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (
            await app.inject({
              url: path + '/categories',
              method: 'PUT',
              headers,
              payload: { categoryIds: [] },
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (await app.inject({ url: path + '/categories', headers })).statusCode,
        ).toBe(403);
      }
      const headers = admin;
      expect(
        (
          await app.inject({
            url: path + '/role',
            method: 'PATCH',
            headers,
            payload: { role: 'admin' },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            url: url + '/' + admin.userId + '/role',
            method: 'PATCH',
            headers,
            payload: { role: 'user' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            url: path + '/categories',
            method: 'PUT',
            headers,
            payload: { categoryIds: [] },
          })
        ).statusCode,
      ).toBe(409);
      const { displayName } = await prisma.user.findUniqueOrThrow({
        where: { id: user.userId },
      });
      const list = await app.inject({
        url: url + '?role=user&limit=1&search=' + displayName.toUpperCase(),
        headers,
      });
      expect(list.headers['cache-control']).toBe('no-store');
      expect(list.json()).toEqual({
        items: [
          {
            displayName,
            id: user.userId,
            avatarUrl: null,
            role: 'user',
            categoryIds: [],
          },
        ],
        total: 1,
      });
    });
    it('checks current assignments and ownership on the original token and records only changes', async () => {
      const admin = await createActor(),
        user = await createActor('user'),
        other = await createActor('moderator');
      const a = await createCategory(randomUUID()),
        b = await createCategory(randomUUID());
      const path = '/api/users/' + user.userId;
      const role = (role: string) =>
        app.inject({
          method: 'PATCH',
          url: path + '/role',
          headers: admin,
          payload: { role },
        });
      const assign = (categoryIds: number[], id = user.userId) =>
        app.inject({
          method: 'PUT',
          url: '/api/users/' + id + '/categories',
          headers: admin,
          payload: { categoryIds },
        });
      const draft = await prisma.event.create({
        data: { authorId: user.userId, categoryId: a.id },
      });
      const get = (url: string, headers = user) => app.inject({ url, headers });
      const card = '/api/events/' + draft.id;
      const managed = '/api/events?scope=managed&status=draft';
      expect((await role('moderator')).statusCode).toBe(200);
      expect((await assign([a.id, a.id])).statusCode).toBe(400);
      expect((await assign([b.id, a.id])).json()).toEqual({
        categoryIds: [a.id, b.id],
      });
      expect((await assign([a.id, b.id])).statusCode).toBe(200);
      expect((await assign([2147483647])).statusCode).toBe(404);
      expect((await assign([a.id], other.userId)).statusCode).toBe(200);
      expect((await get(path)).json().categoryIds).toEqual([a.id, b.id]);
      expect((await get(path, admin)).json()).not.toHaveProperty('categoryIds');
      expect((await get(card)).statusCode).toBe(200);
      expect((await get(card, other)).statusCode).toBe(404);
      expect((await get(managed)).json().total).toBe(1);
      expect((await get(managed, other)).json().total).toBe(0);
      await assign([b.id]);
      expect((await get(card)).statusCode).toBe(404);
      expect((await get(managed + '&categoryId=' + a.id)).statusCode).toBe(403);
      await assign([]);
      expect((await get(path + '/categories')).json()).toEqual({
        categoryIds: [],
      });
      expect((await get(managed)).statusCode).toBe(403);
      await assign([a.id]);
      expect((await role('user')).json()).toMatchObject({
        role: 'user',
        categoryIds: [],
      });
      expect((await get(card)).statusCode).toBe(404);
      expect((await get(card, admin)).statusCode).toBe(200);
      expect((await get(path + '/categories')).statusCode).toBe(403);
      const logs = await prisma.auditLog.findMany({
        where: {
          actorUserId: admin.userId,
          targetType: 'user',
          targetId: user.userId,
        },
        orderBy: { id: 'asc' },
      });
      expect(logs).toHaveLength(6);
      expect(logs.at(-1)).toMatchObject({
        occurredAt: expect.any(Date),
        before: { role: 'moderator', categoryIds: [a.id] },
        after: { role: 'user', categoryIds: [] },
      });
    });
    it('allows archived assignments and audits their removal on deletion', async () => {
      const headers = await createActor(),
        mod = await createActor('moderator');
      const { id } = await createCategory(randomUUID());
      const url = '/api/categories/' + id;
      await app.inject({
        url,
        headers,
        method: 'PATCH',
        payload: { archived: true },
      });
      const path = '/api/users/' + mod.userId + '/categories';
      expect(
        (
          await app.inject({
            url: path,
            headers,
            method: 'PUT',
            payload: { categoryIds: [id] },
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (await app.inject({ url, headers, method: 'DELETE' })).statusCode,
      ).toBe(204);
      expect((await app.inject({ url: path, headers: mod })).json()).toEqual({
        categoryIds: [],
      });
      expect(
        await prisma.auditLog.count({
          where: {
            categoryId: id,
            targetType: 'user',
            targetId: mod.userId,
            reason: 'category_deleted',
          },
        }),
      ).toBe(1);
    });
  },
);
