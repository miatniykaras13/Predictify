import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { closeExpiredEvents } from '../src/events/closing.js';
import { activeAwards } from '../src/modules/results/awards.js';
import { settleResults } from '../src/modules/results/settlement.js';
import {
  app,
  cleanupTestData,
  createActor,
  createCategory,
} from './harness.js';

type Headers = { authorization: string };
const log = { error: vi.fn() };
const initial = { expectedStatus: 'awaiting_result', expectedRevision: 0 };
const completed = (expectedRevision: number) => ({
  expectedStatus: 'completed',
  expectedRevision,
});
const evidence = { explanation: 'Итоги голосования', source: 'Протокол' };

async function fixture(admin: Awaited<ReturnType<typeof createActor>>) {
  const category = await createCategory(randomUUID());
  const event = await prisma.event.create({
    data: {
      authorId: admin.userId,
      categoryId: category.id,
      status: 'open',
      closesAt: new Date(Date.now() + 600_000),
      publishedAt: new Date(),
      outcomes: {
        create: [
          { name: 'Да', normalizedName: 'да', position: 1 },
          { name: 'Нет', normalizedName: 'нет', position: 2 },
        ],
      },
    },
    include: { outcomes: { orderBy: { position: 'asc' } } },
  });
  const [yes, no] = event.outcomes;
  if (!yes || !no) throw new Error('Fixture requires two outcomes');
  const url = `/api/events/${event.id}`;
  const send = (
    path: string,
    payload: object,
    headers: Headers = admin,
    method: 'POST' | 'PATCH' | 'PUT' = 'POST',
  ) => app.inject({ method, url: url + path, headers, payload });
  const vote = (outcomeId: number, voter: Headers) =>
    send('/forecast', { outcomeId }, voter, 'PUT');
  const close = () => send('/close', { reason: 'Приём завершён' });
  const confirm = (outcomeId: number, actor = admin) =>
    send('/result', { ...initial, ...evidence, outcomeId }, actor);
  const card = async () => (await app.inject({ url })).json();
  const snapshot = () =>
    prisma.forecastResult.findMany({
      where: { eventId: event.id },
      orderBy: { outcomeId: 'asc' },
    });
  return {
    event,
    category,
    yes,
    no,
    url,
    send,
    vote,
    close,
    confirm,
    card,
    snapshot,
  };
}

async function assign(userId: number, categoryId: number) {
  await prisma.moderatorCategory.create({ data: { userId, categoryId } });
}

async function points(userId: number) {
  const awards = await prisma.forecastAward.findMany({
    where: { ...activeAwards, forecast: { userId } },
    orderBy: { eventId: 'asc' },
    select: { eventId: true, points: true },
  });
  const [ranking] = await prisma.$queryRaw<
    { points: number; correct: number; settled: number }[]
  >`
    SELECT coalesce(sum(a.points), 0)::int AS points,
           count(*) FILTER (WHERE a.points > 0)::int AS correct,
           count(*)::int AS settled
    FROM app.events e
    JOIN app.forecast_awards a ON a.event_id = e.id AND a.version_id = e.current_version_id
    JOIN app.forecasts f ON f.event_id = a.event_id AND f.id = a.forecast_id
    WHERE e.status = 'completed' AND f.user_id = ${userId}
  `;
  expect(ranking).toEqual({
    points: awards.reduce((total, award) => total + award.points, 0),
    correct: awards.filter((award) => award.points > 0).length,
    settled: awards.length,
  });
  return awards.map((award) => award.points);
}

describe.runIf(process.env.EVENTS_INTEGRATION === '1')(
  'event result commands and settlement',
  () => {
    afterAll(cleanupTestData);

    it('validates leaderboard filters and separates public and personal access', async () => {
      const actor = await createActor();
      const category = await createCategory(randomUUID());
      const query = `categoryId=${category.id}`;
      const empty = await app.inject(`/api/leaderboard?${query}`);
      expect(empty.statusCode).toBe(200);
      expect(empty.json()).toEqual({ items: [], total: 0 });
      expect((await app.inject('/api/leaderboard/me')).statusCode).toBe(401);
      const mine = await app.inject({
        url: `/api/leaderboard/me?${query}`,
        headers: actor,
      });
      expect(mine.statusCode).toBe(200);
      expect(mine.headers['cache-control']).toBe('private, no-store');
      expect(mine.json()).toEqual({ rank: null, points: 0, correctCount: 0 });
      for (const invalid of [
        'categoryId=0',
        'categoryId=2147483648',
        'categoryId=1.5',
        'categoryId=1&categoryId=2',
        'limit=0',
        'limit=101',
        'offset=-1',
        'offset=9007199254740992',
        'extra=1',
      ]) {
        expect(
          (await app.inject(`/api/leaderboard?${invalid}`)).statusCode,
        ).toBe(400);
      }
      expect(
        (
          await app.inject({
            url: '/api/leaderboard/me?limit=1',
            headers: actor,
          })
        ).statusCode,
      ).toBe(400);
    });

    it('ranks ties across pages and reflects settlement, corrections and cancellations by category', async () => {
      const first = await createActor('admin');
      const second = await createActor('moderator');
      const third = await createActor('user');
      const target = await fixture(first);
      const other = await fixture(first);
      const query = `categoryId=${target.category.id}`;
      const otherQuery = `categoryId=${other.category.id}`;
      const list = async (filters: string) => {
        const reply = await app.inject(`/api/leaderboard?${filters}`);
        expect(reply.statusCode).toBe(200);
        return reply.json();
      };
      const mine = async (headers: Headers, filters: string) => {
        const reply = await app.inject({
          url: `/api/leaderboard/me?${filters}`,
          headers,
        });
        expect(reply.statusCode).toBe(200);
        return reply.json();
      };
      const outside = { rank: null, points: 0, correctCount: 0 };
      for (const [voter, outcome] of [
        [first, target.yes],
        [second, target.yes],
        [third, target.no],
      ] as const) {
        expect((await target.vote(outcome.id, voter)).statusCode).toBe(200);
      }
      expect((await other.vote(other.yes.id, third)).statusCode).toBe(200);
      expect((await other.close()).statusCode).toBe(200);
      expect((await other.confirm(other.yes.id)).statusCode).toBe(202);
      await settleResults(log, 2);

      expect((await target.close()).statusCode).toBe(200);
      expect((await target.confirm(target.yes.id)).statusCode).toBe(202);
      expect(await list(query)).toEqual({ items: [], total: 0 });
      expect(await mine(first, query)).toEqual(outside);
      await settleResults(log, 2);
      await prisma.category.update({
        where: { id: target.category.id },
        data: { archivedAt: new Date() },
      });

      for (const [offset, voter, rank, points, correctCount] of [
        [0, first, 1, 150, 1],
        [1, second, 1, 150, 1],
        [2, third, 3, 0, 0],
      ] as const) {
        const user = await prisma.user.findUniqueOrThrow({
          where: { id: voter.userId },
        });
        expect(await list(`${query}&limit=1&offset=${offset}`)).toEqual({
          items: [
            {
              rank,
              points,
              correctCount,
              user: {
                id: user.id,
                displayName: user.displayName,
                avatarUrl: null,
              },
            },
          ],
          total: 3,
        });
        expect(await mine(voter, query)).toEqual({
          rank,
          points,
          correctCount,
        });
      }
      expect(await list(`${query}&limit=1&offset=3`)).toEqual({
        items: [],
        total: 3,
      });
      expect(await mine(third, otherQuery)).toEqual({
        rank: 1,
        points: 100,
        correctCount: 1,
      });
      expect(await list('')).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            user: expect.objectContaining({ id: third.userId }),
            points: 100,
            correctCount: 1,
          }),
        ]),
      });

      const correction = {
        ...completed(1),
        ...evidence,
        outcomeId: target.no.id,
        reason: 'Исправлен протокол',
      };
      expect(
        (await target.send('/result/correct', correction)).statusCode,
      ).toBe(202);
      let checks = 0;
      await settleResults(log, 2, () => ++checks > 2);
      expect(await list(query)).toEqual({ items: [], total: 0 });
      expect(await mine(third, query)).toEqual(outside);
      expect(await mine(third, otherQuery)).toEqual({
        rank: 1,
        points: 100,
        correctCount: 1,
      });

      await settleResults(log, 2);
      expect(await mine(third, query)).toEqual({
        rank: 1,
        points: 300,
        correctCount: 1,
      });
      expect(await mine(first, query)).toEqual({
        rank: 2,
        points: 0,
        correctCount: 0,
      });
      expect(await mine(second, query)).toEqual({
        rank: 2,
        points: 0,
        correctCount: 0,
      });
      expect(await list('')).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            user: expect.objectContaining({ id: third.userId }),
            points: 400,
            correctCount: 2,
          }),
        ]),
      });

      expect(
        (
          await target.send('/cancel', {
            ...completed(2),
            reason: 'Итоги аннулированы',
          })
        ).statusCode,
      ).toBe(200);
      expect(await list(query)).toEqual({ items: [], total: 0 });
      expect(await mine(first, query)).toEqual(outside);
      expect(await mine(third, otherQuery)).toEqual({
        rank: 1,
        points: 100,
        correctCount: 1,
      });
    });

    it('cancels before the deadline without creating a snapshot, then preserves a snapshot after expiry', async () => {
      const admin = await createActor();
      const moderator = await createActor('moderator');
      const user = await createActor('user');
      const open = await fixture(admin);
      const payload = {
        expectedStatus: 'open',
        expectedRevision: 0,
        reason: '  Событие сорвалось  ',
      };
      expect((await open.vote(open.yes.id, user)).statusCode).toBe(200);
      expect((await open.send('/cancel', payload, moderator)).statusCode).toBe(
        403,
      );
      await assign(moderator.userId, open.category.id);
      await prisma.category.update({
        where: { id: open.category.id },
        data: { archivedAt: new Date() },
      });
      expect(
        (await open.send('/cancel', { ...payload, reason: ' ' }, moderator))
          .statusCode,
      ).toBe(400);
      const cancelled = await open.send('/cancel', payload, moderator);
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json()).toMatchObject({
        status: 'cancelled',
        closedAt: expect.any(String),
        closureSnapshot: null,
        result: {
          revision: 1,
          outcomeId: null,
          explanation: null,
          source: null,
          confirmedAt: null,
          reason: 'Событие сорвалось',
          cancelledAt: expect.any(String),
        },
      });
      expect(await open.card()).toEqual(cancelled.json());
      expect((await open.send('/cancel', payload, moderator)).statusCode).toBe(
        409,
      );
      expect((await open.vote(open.no.id, user)).statusCode).toBe(409);
      expect(
        await prisma.forecast.findFirstOrThrow({
          where: { eventId: open.event.id },
        }),
      ).toMatchObject({ outcomeId: open.yes.id });
      expect(await points(user.userId)).toEqual([]);
      const history = await app.inject({
        url: open.url + '/history',
        headers: moderator,
      });
      expect(history.json()).toMatchObject({
        total: 1,
        items: [
          {
            action: 'event.cancelled',
            actorUserId: moderator.userId,
            before: { revision: 0 },
            after: { revision: 1 },
          },
        ],
      });

      const expired = await fixture(admin);
      await expired.vote(expired.yes.id, user);
      await prisma.$executeRaw`UPDATE app.events SET closes_at = clock_timestamp() WHERE id = ${expired.event.id}`;
      expect((await expired.send('/cancel', payload)).statusCode).toBe(409);
      await closeExpiredEvents(log);
      const before = await expired.card();
      const snapshot = await expired.snapshot();
      const after = await expired.send('/cancel', {
        ...initial,
        reason: 'Итоги отменены',
      });
      expect(after.statusCode).toBe(200);
      expect(after.json()).toMatchObject({
        status: 'cancelled',
        closedAt: before.closedAt,
        closureSnapshot: before.closureSnapshot,
      });
      expect(await expired.snapshot()).toEqual(snapshot);
    });

    it('accepts one of two concurrent commands from the same revision', async () => {
      const admin = await createActor();
      const moderator = await createActor('moderator');
      const target = await fixture(admin);
      await assign(moderator.userId, target.category.id);
      expect((await target.close()).statusCode).toBe(200);
      const [confirm, cancel] = await Promise.all([
        target.confirm(target.yes.id, moderator),
        target.send('/cancel', { ...initial, reason: 'Отмена' }, admin),
      ]);
      expect([
        [202, 409],
        [409, 200],
      ]).toContainEqual([confirm.statusCode, cancel.statusCode]);
      expect(
        await prisma.resultRevision.count({
          where: { eventId: target.event.id },
        }),
      ).toBe(1);
      await settleResults(log, 2);
      expect(
        await prisma.forecastAward.count({
          where: { eventId: target.event.id },
        }),
      ).toBe(0);
    });

    it('revises only the target event, retries a failed batch and keeps previous decisions in audit', async () => {
      const admin = await createActor();
      const moderator = await createActor('moderator');
      const [first, second, third] = await Promise.all([
        createActor('user'),
        createActor('user'),
        createActor('user'),
      ]);
      const other = await fixture(admin);
      const target = await fixture(admin);
      await assign(moderator.userId, target.category.id);
      expect((await other.vote(other.yes.id, first)).statusCode).toBe(200);
      expect((await target.vote(target.no.id, first)).statusCode).toBe(200);
      expect((await target.vote(target.yes.id, second)).statusCode).toBe(200);
      expect((await target.vote(target.yes.id, third)).statusCode).toBe(200);
      expect((await other.close()).statusCode).toBe(200);
      expect((await target.close()).statusCode).toBe(200);
      expect((await other.confirm(other.yes.id)).statusCode).toBe(202);
      expect((await target.confirm(target.no.id, moderator)).statusCode).toBe(
        202,
      );
      await settleResults(log, 2);
      expect(await points(first.userId)).toEqual([100, 300]);
      expect(await points(second.userId)).toEqual([0]);
      const snapshot = await target.snapshot();
      const correction = {
        ...completed(1),
        ...evidence,
        outcomeId: target.yes.id,
        reason: 'Сверка протокола',
      };
      const cancellation = {
        ...completed(1),
        reason: 'Результаты аннулированы',
      };
      expect(
        (await target.send('/result/correct', correction, moderator))
          .statusCode,
      ).toBe(403);
      expect(
        (await target.send('/result', cancellation, moderator, 'PATCH'))
          .statusCode,
      ).toBe(400);
      expect(
        (
          await target.send(
            '/result',
            { ...cancellation, source: 'Ссылка' },
            moderator,
            'PATCH',
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await target.send('/cancel', cancellation, moderator)).statusCode,
      ).toBe(403);
      expect(
        (
          await target.send('/result/correct', {
            ...correction,
            outcomeId: target.no.id,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await target.send('/result/correct', {
            ...correction,
            outcomeId: other.yes.id,
          })
        ).statusCode,
      ).toBe(400);

      const corrected = await target.send('/result/correct', correction);
      expect(corrected.statusCode).toBe(202);
      expect(corrected.json()).toMatchObject({
        status: 'calculating',
        result: { revision: 2, outcomeId: target.yes.id },
      });
      for (const method of ['PUT', 'DELETE'] as const) {
        expect(
          (
            await app.inject({
              method,
              url: target.url + '/image',
              headers: admin,
            })
          ).statusCode,
        ).toBe(409);
      }
      expect(
        (
          await target.send(
            '/description',
            { question: 'Правка' },
            admin,
            'PATCH',
          )
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await target.send('/cancel', {
            expectedStatus: 'calculating',
            expectedRevision: 2,
            reason: 'Отмена',
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (await target.send('/result/correct', correction)).statusCode,
      ).toBe(409);
      expect(await points(first.userId)).toEqual([100]);
      expect(await points(second.userId)).toEqual([]);
      const eventId = target.event.id;
      const version = await prisma.event.findUniqueOrThrow({
        where: { id: eventId },
      });
      const versionId = version.currentVersionId;
      if (versionId === null)
        throw new Error('Correction must create a version');
      let checks = 0;
      await settleResults(log, 2, () => ++checks > 2);
      const count = () => prisma.forecastAward.count({ where: { versionId } });
      expect(await count()).toBe(2);
      expect(await points(first.userId)).toEqual([100]);

      // Make the last batch fail validation after adding its award.
      try {
        await prisma.forecastResult.update({
          where: { eventId_outcomeId: { eventId, outcomeId: target.yes.id } },
          data: { voteCount: 1 },
        });
        log.error.mockClear();
        await settleResults(log, 2);
        expect(log.error).toHaveBeenCalledWith(
          expect.objectContaining({ eventId, versionId }),
          'Result settlement failed',
        );
        expect(await count()).toBe(2);
        expect((await target.card()).status).toBe('calculating');
        expect(await points(first.userId)).toEqual([100]);
      } finally {
        await prisma.forecastResult.update({
          where: { eventId_outcomeId: { eventId, outcomeId: target.yes.id } },
          data: { voteCount: 2 },
        });
      }

      await Promise.all([settleResults(log, 2), settleResults(log, 2)]);
      expect(await count()).toBe(3);
      expect(await points(first.userId)).toEqual([100, 0]);
      expect(await points(second.userId)).toEqual([150]);
      const prior = await target.card();
      expect(prior.status).toBe('completed');
      expect(prior.result.confirmedAt).toBe(
        corrected.json().result.confirmedAt,
      );

      const edit = {
        ...completed(2),
        source: 'Уточнённая ссылка',
        reason: 'Ссылка устарела',
      };
      expect(
        (
          await target.send(
            '/result',
            { ...edit, source: evidence.source },
            admin,
            'PATCH',
          )
        ).statusCode,
      ).toBe(400);
      await prisma.$executeRaw`
      ALTER TABLE app.audit_logs ADD CONSTRAINT reject_edit_for_results_test
      CHECK (reason IS DISTINCT FROM 'Ссылка устарела') NOT VALID
    `;
      try {
        expect(
          (await target.send('/result', edit, admin, 'PATCH')).statusCode,
        ).toBe(500);
        expect(await target.card()).toEqual(prior);
      } finally {
        await prisma.$executeRaw`ALTER TABLE app.audit_logs DROP CONSTRAINT reject_edit_for_results_test`;
      }
      const edited = await target.send('/result', edit, admin, 'PATCH');
      expect(edited.statusCode).toBe(200);
      expect(edited.json().result).toMatchObject({
        revision: 3,
        outcomeId: target.yes.id,
        source: edit.source,
        confirmedAt: prior.result.confirmedAt,
      });
      expect(await count()).toBe(3);
      expect(
        (await target.send('/cancel', { ...cancellation, expectedRevision: 2 }))
          .statusCode,
      ).toBe(409);
      expect(
        (await target.send('/cancel', { ...cancellation, expectedRevision: 3 }))
          .statusCode,
      ).toBe(200);
      expect(await points(first.userId)).toEqual([100]);
      expect(await points(second.userId)).toEqual([]);
      expect(await count()).toBe(3);
      expect(await target.snapshot()).toEqual(snapshot);
      const forecasts = await prisma.forecast.findMany({
        where: { eventId },
        select: { awards: { where: activeAwards } },
      });
      expect(forecasts).toEqual([
        { awards: [] },
        { awards: [] },
        { awards: [] },
      ]);
      const history = await app.inject({
        url: target.url + '/history',
        headers: moderator,
      });
      expect(
        history.json().items.map((entry: { action: string }) => entry.action),
      ).toEqual([
        'event.closed',
        'result.confirmed',
        'result.completed',
        'result.corrected',
        'result.completed',
        'result.edited',
        'event.cancelled',
      ]);
    });
  },
);
