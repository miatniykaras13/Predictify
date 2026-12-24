import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { client } from '../src/storage.js';
import { prisma } from '../src/db/prisma.js';
import {
  app,
  cleanupTestData,
  createActor,
  createCategory,
} from './harness.js';

async function assign(userId: number, categoryId: number) {
  await prisma.moderatorCategory.create({ data: { userId, categoryId } });
}

async function moderator(categoryId: number) {
  const actor = await createActor('moderator');
  await assign(actor.userId, categoryId);
  return actor;
}

const future = (days: number) =>
  new Date(Date.now() + days * 86400000).toISOString();

function multipartFile(data: Buffer, type: string, filename = 'image.png') {
  const boundary = '----predictify-events-test';
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { boundary, body };
}

describe.runIf(process.env.EVENTS_INTEGRATION === '1')(
  'event drafts, outcomes and publication',
  () => {
    afterAll(cleanupTestData);

    it('scopes drafts to their author moderator and administrator', async () => {
      const category = await createCategory('Черновики ' + randomUUID());
      const author = await moderator(category.id);
      const other = await moderator(category.id);
      const user = await createActor('user');

      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/events',
            headers: user,
            payload: { categoryId: category.id },
          })
        ).statusCode,
      ).toBe(403);

      const created = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: author,
        payload: { categoryId: category.id, question: 'Вопрос черновика' },
      });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({
        question: 'Вопрос черновика',
        status: 'draft',
        outcomes: [],
        imageUrl: null,
        publishedAt: null,
      });
      const id = created.json().id as number;

      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/events/${id}`,
            headers: author,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/events/${id}`,
            headers: other,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/events/${id}/outcomes`,
            headers: other,
          })
        ).statusCode,
      ).toBe(404);

      const managed = await app.inject({
        method: 'GET',
        url: `/api/events?scope=managed&status=draft&categoryId=${category.id}`,
        headers: author,
      });
      expect(
        managed.json().items.map((item: { id: number }) => item.id),
      ).toEqual([id]);
      const otherManaged = await app.inject({
        method: 'GET',
        url: `/api/events?scope=managed&status=draft&categoryId=${category.id}`,
        headers: other,
      });
      expect(otherManaged.json().total).toBe(0);

      for (const request of [
        {
          method: 'PATCH' as const,
          url: `/api/events/${id}`,
          payload: { question: 'Чужое' },
        },
        { method: 'DELETE' as const, url: `/api/events/${id}` },
        { method: 'POST' as const, url: `/api/events/${id}/publish` },
        {
          method: 'POST' as const,
          url: `/api/events/${id}/outcomes`,
          payload: { name: 'Да' },
        },
      ]) {
        const response = await app.inject({
          ...request,
          headers: other,
        });
        expect(response.statusCode).toBe(403);
      }

      const moved = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        headers: author,
        payload: { question: 'Исправленный вопрос', description: 'Пояснение' },
      });
      expect(moved.statusCode).toBe(200);
      expect(moved.json().question).toBe('Исправленный вопрос');
      expect(moved.json().description).toBe('Пояснение');

      const protectedField = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        headers: author,
        payload: { status: 'open' },
      });
      expect(protectedField.statusCode).toBe(400);

      const logs = await prisma.auditLog.findMany({
        where: { targetType: 'event', targetId: id },
        orderBy: { id: 'asc' },
      });
      expect(logs.map((log) => log.action)).toEqual([
        'draft.created',
        'draft.updated',
      ]);
      const [createdLog, updatedLog] = logs;
      expect(createdLog?.after).toMatchObject({ authorId: author.userId });
      expect(updatedLog?.before).toMatchObject({
        authorId: author.userId,
        question: 'Вопрос черновика',
      });
      expect(updatedLog?.after).toMatchObject({
        authorId: author.userId,
        question: 'Исправленный вопрос',
        description: 'Пояснение',
      });

      await prisma.moderatorCategory.delete({
        where: {
          userId_categoryId: { userId: author.userId, categoryId: category.id },
        },
      });
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/events/${id}`,
            headers: author,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/events/${id}`,
            headers: author,
            payload: { question: 'После снятия' },
          })
        ).statusCode,
      ).toBe(403);
      await assign(author.userId, category.id);

      const archivedCategory = await createCategory('Архив ' + randomUUID());
      await prisma.category.update({
        where: { id: archivedCategory.id },
        data: { archivedAt: new Date() },
      });
      await assign(author.userId, archivedCategory.id);
      const admin = await createActor('admin');
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/events',
            headers: admin,
            payload: { categoryId: archivedCategory.id },
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/events/${id}`,
            headers: author,
            payload: { categoryId: archivedCategory.id },
          })
        ).statusCode,
      ).toBe(409);

      const otherCategory = await createCategory('Другая ' + randomUUID());
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/events/${id}`,
            headers: author,
            payload: { categoryId: otherCategory.id },
          })
        ).statusCode,
      ).toBe(403);
      await assign(author.userId, otherCategory.id);
      const movedCategory = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        headers: author,
        payload: { categoryId: otherCategory.id },
      });
      expect(movedCategory.statusCode).toBe(200);
      expect(movedCategory.json().category.id).toBe(otherCategory.id);

      const removed = await app.inject({
        method: 'DELETE',
        url: `/api/events/${id}`,
        headers: author,
      });
      expect(removed.statusCode).toBe(204);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/events/${id}`,
            headers: admin,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        await prisma.auditLog.count({
          where: { action: 'draft.deleted', targetId: id },
        }),
      ).toBe(1);
    });

    it('maintains unique outcomes and continuous positions', async () => {
      const category = await createCategory('Исходы ' + randomUUID());
      const author = await moderator(category.id);
      const created = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: author,
        payload: { categoryId: category.id },
      });
      const id = created.json().id as number;
      const add = (name: string) =>
        app.inject({
          method: 'POST',
          url: `/api/events/${id}/outcomes`,
          headers: author,
          payload: { name },
        });

      const first = await add('  Первый   исход ');
      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({ name: 'Первый исход', position: 1 });
      expect((await add('первый   ИСХОД')).statusCode).toBe(409);
      expect((await add('')).statusCode).toBe(400);
      const second = await add('Второй');
      const third = await add('Третий');
      expect([second.json().position, third.json().position]).toEqual([2, 3]);

      const renamedDuplicate = await app.inject({
        method: 'PATCH',
        url: `/api/outcomes/${second.json().id}`,
        headers: author,
        payload: { name: 'ТРЕТИЙ' },
      });
      expect(renamedDuplicate.statusCode).toBe(409);

      const renamed = await app.inject({
        method: 'PATCH',
        url: `/api/outcomes/${second.json().id}`,
        headers: author,
        payload: { name: '  Второй  вариант ' },
      });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json()).toMatchObject({
        name: 'Второй вариант',
        position: 2,
      });

      const moved = await app.inject({
        method: 'PATCH',
        url: `/api/outcomes/${third.json().id}`,
        headers: author,
        payload: { position: 1 },
      });
      expect(moved.statusCode).toBe(200);
      expect(moved.json().position).toBe(1);

      const invalidPosition = await app.inject({
        method: 'PATCH',
        url: `/api/outcomes/${third.json().id}`,
        headers: author,
        payload: { position: 4 },
      });
      expect(invalidPosition.statusCode).toBe(400);

      const ordered = await app.inject({
        method: 'GET',
        url: `/api/events/${id}/outcomes`,
        headers: author,
      });
      expect(ordered.json()).toEqual({
        items: [
          { id: third.json().id, name: 'Третий', position: 1 },
          { id: first.json().id, name: 'Первый исход', position: 2 },
          { id: second.json().id, name: 'Второй вариант', position: 3 },
        ],
        total: 3,
      });

      const removed = await app.inject({
        method: 'DELETE',
        url: `/api/outcomes/${second.json().id}`,
        headers: author,
      });
      expect(removed.statusCode).toBe(204);
      const remaining = await app.inject({
        method: 'GET',
        url: `/api/events/${id}/outcomes`,
        headers: author,
      });
      expect(remaining.json()).toEqual({
        items: [
          { id: third.json().id, name: 'Третий', position: 1 },
          { id: first.json().id, name: 'Первый исход', position: 2 },
        ],
        total: 2,
      });

      const outcomeLogs = await prisma.auditLog.findMany({
        where: { categoryId: category.id, targetType: 'outcome' },
        orderBy: { id: 'asc' },
      });
      expect(outcomeLogs.map((log) => log.action)).toEqual([
        'outcome.created',
        'outcome.created',
        'outcome.created',
        'outcome.updated',
        'outcome.updated',
        'outcome.deleted',
      ]);
      const [firstOutcomeLog] = outcomeLogs;
      expect(firstOutcomeLog?.after).toMatchObject({
        authorId: author.userId,
        name: 'Первый исход',
      });
    });

    it('maintains outcome positions when the list exceeds 1,000 entries', async () => {
      const category = await createCategory('Длинный список ' + randomUUID());
      const actor = await moderator(category.id);
      const created = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: actor,
        payload: { categoryId: category.id },
      });
      const eventId = created.json().id as number;
      const outcomes = await prisma.outcome.createManyAndReturn({
        data: Array.from({ length: 1_001 }, (_, index) => ({
          eventId,
          name: String(index),
          normalizedName: String(index),
          position: index + 1,
        })),
      });
      const first = outcomes.find(({ position }) => position === 1)!;
      const moved = await app.inject({
        method: 'PATCH',
        url: `/api/outcomes/${first.id}`,
        headers: actor,
        payload: { position: 1_001 },
      });

      expect(moved.statusCode).toBe(200);
      const current = await prisma.outcome.findMany({
        where: { eventId },
        orderBy: { position: 'asc' },
      });
      expect(current.map(({ position }) => position)).toEqual(
        Array.from({ length: 1_001 }, (_, index) => index + 1),
      );
      expect(current.at(-1)?.id).toBe(first.id);
    });

    it('validates publication and freezes drafts after publishing', async () => {
      const category = await createCategory('Публикация ' + randomUUID());
      const author = await moderator(category.id);
      const other = await createCategory('Другая ' + randomUUID());
      const created = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: author,
        payload: {
          categoryId: category.id,
          question: 'Кто победит?',
          closesAt: future(10),
          expectedResultAt: future(10),
        },
      });
      const id = created.json().id as number;
      const publish = () =>
        app.inject({
          method: 'POST',
          url: `/api/events/${id}/publish`,
          headers: author,
        });
      const add = (name: string) =>
        app.inject({
          method: 'POST',
          url: `/api/events/${id}/outcomes`,
          headers: author,
          payload: { name },
        });

      expect((await publish()).statusCode).toBe(400);

      const dates = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        headers: author,
        payload: {
          criteria: 'Критерии',
          verificationSource: 'Источник',
          closesAt: future(10),
          expectedResultAt: future(5),
        },
      });
      expect(dates.statusCode).toBe(400);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/events/${id}`,
            headers: author,
            payload: { categoryId: other.id },
          })
        ).statusCode,
      ).toBe(403);

      const ready = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        headers: author,
        payload: {
          criteria: 'Критерии',
          verificationSource: 'Источник',
          closesAt: future(10),
          expectedResultAt: future(10),
        },
      });
      expect(ready.statusCode).toBe(200);
      expect((await publish()).statusCode).toBe(400);

      const first = await add('Да');
      expect((await publish()).statusCode).toBe(400);
      const second = await add('Нет');

      const expired = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: author,
        payload: {
          categoryId: category.id,
          question: 'Истёкший',
          criteria: 'Критерии',
          verificationSource: 'Источник',
          closesAt: '2020-01-01T00:00:00.000Z',
          expectedResultAt: future(1),
        },
      });
      const expiredId = expired.json().id as number;
      await app.inject({
        method: 'POST',
        url: `/api/events/${expiredId}/outcomes`,
        headers: author,
        payload: { name: 'Да' },
      });
      await app.inject({
        method: 'POST',
        url: `/api/events/${expiredId}/outcomes`,
        headers: author,
        payload: { name: 'Нет' },
      });
      const expiredPublish = await app.inject({
        method: 'POST',
        url: `/api/events/${expiredId}/publish`,
        headers: author,
      });
      expect(expiredPublish.statusCode).toBe(400);

      const unexpectedBody = await app.inject({
        method: 'POST',
        url: `/api/events/${id}/publish`,
        headers: author,
        payload: { status: 'open' },
      });
      expect(unexpectedBody.statusCode).toBe(400);

      const storedDraft = await prisma.event.findUniqueOrThrow({
        where: { id },
      });
      const noChanges = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        headers: author,
        payload: { question: 'Кто победит?' },
      });
      expect(noChanges.json().updatedAt).toBe(
        storedDraft.updatedAt.toISOString(),
      );

      const publishedResponse = await app.inject({
        method: 'POST',
        url: `/api/events/${id}/publish`,
        headers: author,
      });
      expect(publishedResponse.statusCode).toBe(200);
      expect(publishedResponse.json()).toMatchObject({
        id,
        status: 'open',
        publishedAt: expect.any(String),
      });
      expect(
        publishedResponse.json().outcomes.map((o: { id: number }) => o.id),
      ).toEqual([first.json().id, second.json().id]);

      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/events/${id}`,
            headers: author,
            payload: { question: 'Нельзя' },
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await app.inject({
            method: 'DELETE',
            url: `/api/events/${id}`,
            headers: author,
          })
        ).statusCode,
      ).toBe(409);
      for (const request of [
        {
          method: 'POST' as const,
          url: `/api/events/${id}/outcomes`,
          payload: { name: 'Третий' },
        },
        {
          method: 'PATCH' as const,
          url: `/api/outcomes/${first.json().id}`,
          payload: { name: 'Нет2' },
        },
        { method: 'DELETE' as const, url: `/api/outcomes/${first.json().id}` },
      ])
        expect(
          (await app.inject({ ...request, headers: author })).statusCode,
        ).toBe(409);

      const audit = await prisma.auditLog.findMany({
        where: { targetType: 'event', targetId: id },
      });
      expect(audit.map((log) => log.action)).toEqual(
        expect.arrayContaining([
          'draft.created',
          'draft.updated',
          'event.published',
        ]),
      );
      expect(
        audit.find((log) => log.action === 'event.published'),
      ).toMatchObject({
        before: { publishedAt: null },
        after: { publishedAt: publishedResponse.json().publishedAt },
      });

      await prisma.event.update({
        where: { id },
        data: { status: 'calculating' },
      });
      for (const method of ['PUT', 'DELETE'] as const) {
        const response = await app.inject({
          method,
          url: `/api/events/${id}/image`,
          headers: author,
        });
        expect(response.statusCode).toBe(409);
      }
    });

    it('serializes archiving with publishing', async () => {
      const admin = await createActor('admin');
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const category = await createCategory('Гонка ' + randomUUID());
        const author = await moderator(category.id);
        const created = await app.inject({
          method: 'POST',
          url: '/api/events',
          headers: author,
          payload: {
            categoryId: category.id,
            question: 'Гонка',
            criteria: 'Критерии',
            verificationSource: 'Источник',
            closesAt: future(10),
            expectedResultAt: future(10),
          },
        });
        const id = created.json().id as number;
        await app.inject({
          method: 'POST',
          url: `/api/events/${id}/outcomes`,
          headers: author,
          payload: { name: 'Да' },
        });
        await app.inject({
          method: 'POST',
          url: `/api/events/${id}/outcomes`,
          headers: author,
          payload: { name: 'Нет' },
        });
        const [archived, published] = await Promise.all([
          app.inject({
            method: 'PATCH',
            url: `/api/categories/${category.id}`,
            headers: admin,
            payload: { archived: true },
          }),
          app.inject({
            method: 'POST',
            url: `/api/events/${id}/publish`,
            headers: author,
          }),
        ]);
        expect(archived.statusCode).toBe(200);
        const row = await prisma.event.findUnique({ where: { id } });
        if (published.statusCode === 200) {
          expect(row?.status).toBe('open');
          expect(published.json().status).toBe('open');
        } else {
          expect(published.statusCode).toBe(404);
          expect(row).toBeNull();
        }
      }
    });

    it.runIf(
      process.env.EVENT_IMAGES_INTEGRATION === '1' &&
        process.env.MINIO_EVENTS_BUCKET?.startsWith('test-'),
    )('validates, replaces and removes event images with audit', async () => {
      const category = await createCategory('Фото ' + randomUUID());
      const author = await moderator(category.id);
      const other = await moderator(category.id);
      const user = await createActor('user');
      const created = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: author,
        payload: { categoryId: category.id, question: 'С изображением' },
      });
      const id = created.json().id as number;
      const storage = client();
      const bucket = process.env.MINIO_EVENTS_BUCKET!;
      const keys: string[] = [];
      const png = await sharp({
        create: {
          width: 8,
          height: 8,
          channels: 3,
          background: { r: 255, g: 0, b: 0 },
        },
      })
        .png()
        .toBuffer();
      const upload = (
        headers: Record<string, unknown>,
        data: Buffer,
        type: string,
      ) => {
        const { boundary, body } = multipartFile(data, type);
        return app.inject({
          method: 'PUT',
          url: `/api/events/${id}/image`,
          headers: {
            ...headers,
            'content-type': `multipart/form-data; boundary=${boundary}`,
          },
          payload: body,
        });
      };
      try {
        expect((await upload({}, png, 'image/png')).statusCode).toBe(401);
        expect((await upload(user, png, 'image/png')).statusCode).toBe(403);
        expect((await upload(other, png, 'image/png')).statusCode).toBe(403);
        expect(
          (await upload(author, Buffer.from('not an image'), 'image/png'))
            .statusCode,
        ).toBe(400);
        expect((await upload(author, bigPng(), 'image/png')).statusCode).toBe(
          400,
        );

        const uploaded = await upload(author, png, 'image/png');
        expect(uploaded.statusCode).toBe(200);
        expect(uploaded.json()).toEqual({
          imageUrl: `http://localhost:5173/api/events/${id}/image`,
        });
        const first = await prisma.event.findUniqueOrThrow({
          where: { id },
        });
        expect(first.imageKey).toMatch(/^events\/.+\.webp$/);
        keys.push(first.imageKey!);

        const served = await app.inject({
          method: 'GET',
          url: `/api/events/${id}/image`,
          headers: author,
        });
        expect(served.statusCode).toBe(200);
        expect(served.headers['content-type']).toBe('image/webp');
        expect(
          (await storage.statObject(bucket, first.imageKey!)).size,
        ).toBeGreaterThan(0);

        const card = await app.inject({
          method: 'GET',
          url: `/api/events/${id}`,
          headers: author,
        });
        expect(card.json().imageUrl).toBe(
          `http://localhost:5173/api/events/${id}/image`,
        );

        const replaced = await upload(author, png, 'image/png');
        expect(replaced.statusCode).toBe(200);
        const second = await prisma.event.findUniqueOrThrow({
          where: { id },
        });
        expect(second.imageKey).not.toBe(first.imageKey);
        keys.push(second.imageKey!);
        await expect(
          storage.statObject(bucket, first.imageKey!),
        ).rejects.toMatchObject({ code: 'NotFound' });

        const removed = await app.inject({
          method: 'DELETE',
          url: `/api/events/${id}/image`,
          headers: author,
        });
        expect(removed.statusCode).toBe(204);
        expect(
          (await prisma.event.findUniqueOrThrow({ where: { id } })).imageKey,
        ).toBeNull();
        await expect(
          storage.statObject(bucket, second.imageKey!),
        ).rejects.toMatchObject({ code: 'NotFound' });
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/events/${id}/image`,
              headers: author,
            })
          ).statusCode,
        ).toBe(404);

        const logs = await prisma.auditLog.findMany({
          where: { targetType: 'event', targetId: id },
          orderBy: { id: 'asc' },
        });
        const imageLogs = logs.filter((log) =>
          log.action.startsWith('event.image.'),
        );
        expect(imageLogs.map((log) => log.action)).toEqual([
          'event.image.updated',
          'event.image.updated',
          'event.image.deleted',
        ]);
        const [firstLog, secondLog, thirdLog] = imageLogs;
        expect(firstLog).toMatchObject({
          before: { imageKey: null, status: 'draft', authorId: author.userId },
          after: {
            imageKey: first.imageKey,
            status: 'draft',
            authorId: author.userId,
          },
        });
        expect(secondLog?.before).toEqual({
          imageKey: first.imageKey,
          status: 'draft',
          authorId: author.userId,
        });
        expect(thirdLog?.after).toEqual({
          imageKey: null,
          status: 'draft',
          authorId: author.userId,
        });
        expect(thirdLog?.before).toEqual({
          imageKey: second.imageKey,
          status: 'draft',
          authorId: author.userId,
        });

        const draftTwo = await app.inject({
          method: 'POST',
          url: '/api/events',
          headers: author,
          payload: { categoryId: category.id, question: 'Удаление' },
        });
        const draftTwoId = draftTwo.json().id as number;
        const { boundary, body } = multipartFile(png, 'image/png');
        const uploadedTwo = await app.inject({
          method: 'PUT',
          url: `/api/events/${draftTwoId}/image`,
          headers: {
            ...author,
            'content-type': `multipart/form-data; boundary=${boundary}`,
          },
          payload: body,
        });
        expect(uploadedTwo.statusCode).toBe(200);
        const draftTwoKey = (
          await prisma.event.findUniqueOrThrow({ where: { id: draftTwoId } })
        ).imageKey!;
        keys.push(draftTwoKey);
        expect(
          (
            await app.inject({
              method: 'DELETE',
              url: `/api/events/${draftTwoId}`,
              headers: author,
            })
          ).statusCode,
        ).toBe(204);
        await expect(
          storage.statObject(bucket, draftTwoKey),
        ).rejects.toMatchObject({ code: 'NotFound' });
      } finally {
        const existing = keys.filter(Boolean);
        if (existing.length)
          await storage.removeObjects(bucket, existing).catch(() => undefined);
      }
    });
  },
);

function bigPng() {
  return Buffer.alloc(5_000_100, 1);
}
