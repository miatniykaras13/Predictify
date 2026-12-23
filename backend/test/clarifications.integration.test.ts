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

const future = (days: number) =>
  new Date(Date.now() + days * 86400000).toISOString();

async function assign(userId: number, categoryId: number) {
  await prisma.moderatorCategory.create({ data: { userId, categoryId } });
}

async function moderator(categoryId: number) {
  const actor = await createActor('moderator');
  await assign(actor.userId, categoryId);
  return actor;
}

async function publishedEvent(
  headers: { authorization: string },
  categoryId: number,
  question = 'Вопрос события',
) {
  const created = await app.inject({
    method: 'POST',
    url: '/api/events',
    headers,
    payload: {
      categoryId,
      question,
      description: 'Старое пояснение',
      criteria: 'Критерии',
      verificationSource: 'Источник',
      closesAt: future(5),
      expectedResultAt: future(6),
    },
  });
  const id = created.json().id as number;
  await app.inject({
    method: 'POST',
    url: `/api/events/${id}/outcomes`,
    headers,
    payload: { name: 'Да' },
  });
  await app.inject({
    method: 'POST',
    url: `/api/events/${id}/outcomes`,
    headers,
    payload: { name: 'Нет' },
  });
  const published = await app.inject({
    method: 'POST',
    url: `/api/events/${id}/publish`,
    headers,
  });
  expect(published.statusCode).toBe(200);
  return id;
}

describe.runIf(process.env.EVENTS_INTEGRATION === '1')(
  'published event clarifications and history',
  () => {
    afterAll(cleanupTestData);

    it('edits only question and description of a published event', async () => {
      const category = await createCategory('Уточнения ' + randomUUID());
      const author = await moderator(category.id);
      const otherModerator = await moderator(category.id);
      const stranger = await moderator(
        (await createCategory('Чужая ' + randomUUID())).id,
      );
      const user = await createActor('user');
      const admin = await createActor('admin');
      const id = await publishedEvent(author, category.id);

      const guest = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}/description`,
        payload: { question: 'Аноним' },
      });
      expect(guest.statusCode).toBe(401);
      for (const headers of [user, stranger]) {
        expect(
          (
            await app.inject({
              method: 'PATCH',
              url: `/api/events/${id}/description`,
              headers,
              payload: { question: 'Нельзя' },
            })
          ).statusCode,
        ).toBe(403);
      }

      const patched = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}/description`,
        headers: author,
        payload: {
          question: 'Исправленный вопрос',
          description: 'Новое пояснение',
        },
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json()).toMatchObject({
        question: 'Исправленный вопрос',
        description: 'Новое пояснение',
        criteria: 'Критерии',
        verificationSource: 'Источник',
      });

      const byOther = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}/description`,
        headers: otherModerator,
        payload: { description: 'Пояснение другого модератора' },
      });
      expect(byOther.statusCode).toBe(200);
      expect(byOther.json().description).toBe('Пояснение другого модератора');

      const cleared = await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}/description`,
        headers: author,
        payload: { description: null },
      });
      expect(cleared.statusCode).toBe(200);
      expect(cleared.json().description).toBeNull();
      expect(cleared.json().question).toBe('Исправленный вопрос');

      const beforeProtected = await prisma.event.findUniqueOrThrow({
        where: { id },
      });
      for (const payload of [
        {},
        { question: '   ' },
        { question: null },
        { categoryId: category.id },
        { criteria: 'Другие критерии' },
        { verificationSource: 'Другой источник' },
        { closesAt: future(1) },
        { expectedResultAt: future(2) },
        { status: 'open' },
        { imageKey: 'events/hack.webp' },
        { authorId: user.userId },
      ]) {
        const response = await app.inject({
          method: 'PATCH',
          url: `/api/events/${id}/description`,
          headers: author,
          payload,
        });
        expect(response.statusCode).toBe(400);
      }
      const afterProtected = await prisma.event.findUniqueOrThrow({
        where: { id },
      });
      expect(afterProtected).toMatchObject({
        question: beforeProtected.question,
        description: beforeProtected.description,
        categoryId: beforeProtected.categoryId,
        criteria: beforeProtected.criteria,
        verificationSource: beforeProtected.verificationSource,
        closesAt: beforeProtected.closesAt,
        expectedResultAt: beforeProtected.expectedResultAt,
        status: 'open',
        imageKey: beforeProtected.imageKey,
      });

      const draft = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: author,
        payload: { categoryId: category.id, question: 'Черновик' },
      });
      const draftEdit = await app.inject({
        method: 'PATCH',
        url: `/api/events/${draft.json().id}/description`,
        headers: author,
        payload: { question: 'Черновик через уточнение' },
      });
      expect(draftEdit.statusCode).toBe(409);

      const history = await app.inject({
        method: 'GET',
        url: `/api/audit-logs?targetType=event&targetId=${id}`,
        headers: author,
      });
      expect(history.statusCode).toBe(200);
      const actions = history
        .json()
        .items.map((item: { action: string }) => item.action);
      expect(actions).toEqual([
        'draft.created',
        'event.published',
        'event.updated',
        'event.updated',
        'event.updated',
      ]);
      const updates = history
        .json()
        .items.filter(
          (item: { action: string }) => item.action === 'event.updated',
        );
      expect(updates).toHaveLength(3);
      expect(updates[0]).toMatchObject({
        actorUserId: author.userId,
        targetType: 'event',
        targetId: id,
        categoryId: category.id,
        before: {
          status: 'open',
          authorId: author.userId,
          question: 'Вопрос события',
          description: 'Старое пояснение',
        },
        after: {
          status: 'open',
          authorId: author.userId,
          question: 'Исправленный вопрос',
          description: 'Новое пояснение',
        },
      });
      expect(updates[1]).toMatchObject({ actorUserId: otherModerator.userId });
      expect(updates[2].after).toMatchObject({
        question: 'Исправленный вопрос',
        description: null,
      });

      const strangerHistory = await app.inject({
        method: 'GET',
        url: `/api/audit-logs?targetType=event&targetId=${id}`,
        headers: stranger,
      });
      expect(strangerHistory.json()).toEqual({ items: [], total: 0 });

      const filtered = await app.inject({
        method: 'GET',
        url: `/api/audit-logs?categoryId=${category.id}&targetType=event&targetId=${id}&limit=2&offset=1`,
        headers: admin,
      });
      expect(filtered.json().total).toBe(5);
      expect(filtered.json().items).toHaveLength(2);
      expect(filtered.json().items[0].action).toBe('event.published');

      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/audit-logs`,
            headers: user,
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (await app.inject({ method: 'GET', url: '/api/audit-logs' }))
          .statusCode,
      ).toBe(401);
    });

    it('shows draft history only to its author and administrator', async () => {
      const category = await createCategory('История ' + randomUUID());
      const author = await moderator(category.id);
      const other = await moderator(category.id);
      const admin = await createActor('admin');
      const created = await app.inject({
        method: 'POST',
        url: '/api/events',
        headers: author,
        payload: { categoryId: category.id, question: 'Черновик' },
      });
      const id = created.json().id as number;
      const outcome = await app.inject({
        method: 'POST',
        url: `/api/events/${id}/outcomes`,
        headers: author,
        payload: { name: 'Да' },
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/events/${id}`,
        headers: author,
        payload: { question: 'Черновик обновлён' },
      });

      const history = (headers: Record<string, string | number>) =>
        app.inject({
          method: 'GET',
          url: `/api/audit-logs?targetType=event&targetId=${id}`,
          headers,
        });
      expect((await history(other)).json()).toEqual({ items: [], total: 0 });
      expect((await history(author)).json().total).toBe(2);
      expect((await history(admin)).json().total).toBe(2);

      const outcomeHistory = (headers: Record<string, string | number>) =>
        app.inject({
          method: 'GET',
          url: `/api/audit-logs?targetType=outcome&targetId=${outcome.json().id}`,
          headers,
        });
      expect((await outcomeHistory(other)).json()).toEqual({
        items: [],
        total: 0,
      });
      expect((await outcomeHistory(author)).json().total).toBe(1);

      const publishedId = await publishedEvent(
        author,
        category.id,
        'Опубликованное ' + randomUUID(),
      );
      const publishedForOther = await app.inject({
        method: 'GET',
        url: `/api/audit-logs?targetType=event&targetId=${publishedId}`,
        headers: other,
      });
      expect(
        publishedForOther
          .json()
          .items.some(
            (item: { action: string }) => item.action === 'event.published',
          ),
      ).toBe(true);

      await app.inject({
        method: 'DELETE',
        url: `/api/events/${id}`,
        headers: author,
      });
      expect((await history(other)).json()).toEqual({ items: [], total: 0 });
      expect(
        (await history(author))
          .json()
          .items.map((item: { action: string }) => item.action),
      ).toEqual(['draft.created', 'draft.updated', 'draft.deleted']);
      expect((await history(admin)).json().total).toBe(3);
    });

    it('rolls back a clarification when the audit write fails', async () => {
      const category = await createCategory('Откат ' + randomUUID());
      const author = await moderator(category.id);
      const id = await publishedEvent(author, category.id);
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
      const fn = `app.test_fail_audit_${suffix}`;
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION ${fn}() RETURNS trigger AS $$ BEGIN IF NEW.action = 'event.updated' THEN RAISE EXCEPTION 'audit failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER test_fail_audit_${suffix} BEFORE INSERT ON app.audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        const failed = await app.inject({
          method: 'PATCH',
          url: `/api/events/${id}/description`,
          headers: author,
          payload: { question: 'Не сохранится' },
        });
        expect(failed.statusCode).toBe(500);
        const row = await prisma.event.findUniqueOrThrow({ where: { id } });
        expect(row.question).toBe('Вопрос события');
      } finally {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS test_fail_audit_${suffix} ON app.audit_logs`,
        );
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
      }
    });

    it.runIf(
      process.env.EVENT_IMAGES_INTEGRATION === '1' &&
        process.env.MINIO_EVENTS_BUCKET?.startsWith('test-'),
    )(
      'lets category moderators manage published event images with audit',
      async () => {
        const category = await createCategory('Фото события ' + randomUUID());
        const author = await moderator(category.id);
        const other = await moderator(category.id);
        const stranger = await moderator(
          (await createCategory('Чужая ' + randomUUID())).id,
        );
        const user = await createActor('user');
        const id = await publishedEvent(author, category.id);
        const storage = client();
        const bucket = process.env.MINIO_EVENTS_BUCKET!;
        const keys: string[] = [];
        const boundary = '----predictify-image-test';
        const png = await sharp({
          create: {
            width: 8,
            height: 8,
            channels: 3,
            background: { r: 0, g: 128, b: 255 },
          },
        })
          .png()
          .toBuffer();
        const upload = (headers: Record<string, unknown>, data: Buffer) => {
          const body = Buffer.concat([
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="event.png"\r\nContent-Type: image/png\r\n\r\n`,
            ),
            data,
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]);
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
          expect((await upload(stranger, png)).statusCode).toBe(403);
          expect((await upload(user, png)).statusCode).toBe(403);

          const added = await upload(other, png);
          expect(added.statusCode).toBe(200);
          expect(added.json()).toEqual({
            imageUrl: `http://localhost:5173/api/events/${id}/image`,
          });
          const firstKey = (
            await prisma.event.findUniqueOrThrow({ where: { id } })
          ).imageKey!;
          keys.push(firstKey);

          const replaced = await upload(author, png);
          expect(replaced.statusCode).toBe(200);
          const secondKey = (
            await prisma.event.findUniqueOrThrow({ where: { id } })
          ).imageKey!;
          keys.push(secondKey);
          expect(secondKey).not.toBe(firstKey);

          const removed = await app.inject({
            method: 'DELETE',
            url: `/api/events/${id}/image`,
            headers: other,
          });
          expect(removed.statusCode).toBe(204);
          expect(
            (
              await app.inject({
                method: 'DELETE',
                url: `/api/events/${id}/image`,
                headers: stranger,
              })
            ).statusCode,
          ).toBe(403);

          const audit = await prisma.auditLog.findMany({
            where: { targetType: 'event', targetId: id },
            orderBy: { id: 'asc' },
          });
          const imageLogs = audit.filter((log) =>
            log.action.startsWith('event.image.'),
          );
          expect(imageLogs.map((log) => log.action)).toEqual([
            'event.image.updated',
            'event.image.updated',
            'event.image.deleted',
          ]);
          expect(imageLogs[0]).toMatchObject({
            actorUserId: other.userId,
            categoryId: category.id,
            before: {
              imageKey: null,
              status: 'open',
              authorId: author.userId,
            },
            after: {
              imageKey: firstKey,
              status: 'open',
              authorId: author.userId,
            },
          });
          expect(imageLogs[2]).toMatchObject({
            actorUserId: other.userId,
            before: { imageKey: secondKey, status: 'open' },
            after: { imageKey: null, status: 'open' },
          });

          const history = await app.inject({
            method: 'GET',
            url: `/api/audit-logs?targetType=event&targetId=${id}`,
            headers: other,
          });
          expect(
            history
              .json()
              .items.filter((item: { action: string }) =>
                item.action.startsWith('event.image.'),
              ),
          ).toHaveLength(3);

          const draft = await app.inject({
            method: 'POST',
            url: '/api/events',
            headers: author,
            payload: { categoryId: category.id, question: 'Черновик с фото' },
          });
          const draftId = draft.json().id as number;
          const draftBody = Buffer.concat([
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="draft.png"\r\nContent-Type: image/png\r\n\r\n`,
            ),
            png,
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]);
          const draftUpload = await app.inject({
            method: 'PUT',
            url: `/api/events/${draftId}/image`,
            headers: {
              ...author,
              'content-type': `multipart/form-data; boundary=${boundary}`,
            },
            payload: draftBody,
          });
          expect(draftUpload.statusCode).toBe(200);
          const draftKey = (
            await prisma.event.findUniqueOrThrow({ where: { id: draftId } })
          ).imageKey!;
          keys.push(draftKey);
          const draftForOther = await app.inject({
            method: 'GET',
            url: `/api/audit-logs?targetType=event&targetId=${draftId}`,
            headers: other,
          });
          expect(draftForOther.json()).toEqual({ items: [], total: 0 });
          const draftForAuthor = await app.inject({
            method: 'GET',
            url: `/api/audit-logs?targetType=event&targetId=${draftId}`,
            headers: author,
          });
          expect(
            draftForAuthor
              .json()
              .items.map((item: { action: string }) => item.action),
          ).toEqual(['draft.created', 'event.image.updated']);
        } finally {
          const existing = keys.filter(Boolean);
          if (existing.length)
            await storage
              .removeObjects(bucket, existing)
              .catch(() => undefined);
        }
      },
    );
  },
);
