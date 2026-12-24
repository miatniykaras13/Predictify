import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import {
  app,
  cleanupTestData,
  createActor,
  createCategory,
} from './harness.js';

async function fixture() {
  const author = await createActor();
  const category = await createCategory(randomUUID());
  const event = await prisma.event.create({
    data: {
      authorId: author.userId,
      categoryId: category.id,
      status: 'open',
      question: 'Тестовый прогноз',
      closesAt: new Date(Date.now() + 60_000),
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
  if (!yes || !no) throw new Error('Для теста нужны два исхода.');
  const url = `/api/events/${event.id}/forecast`;
  const user = await createActor('user');
  const save = (outcomeId: number) =>
    app.inject({ method: 'PUT', url, headers: user, payload: { outcomeId } });
  return { event, yes, no, url, user, save };
}

describe.runIf(process.env.EVENTS_INTEGRATION === '1')(
  'forecasts on migrated database',
  () => {
    afterAll(cleanupTestData);

    it('creates, repeats and replaces a forecast without duplicate votes', async () => {
      const { event, yes, no, url, user, save } = await fixture();
      const other = await createActor('user');
      const preview = await app.inject({ url: `${url}-quotes` });
      expect(preview.statusCode).toBe(200);
      expect(preview.json().outcomes).toContainEqual({
        outcomeId: yes.id,
        votes: 0,
        coefficient: 2,
        preliminaryReward: 200,
      });
      const first = await save(yes.id);
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({
        outcomeId: yes.id,
        coefficient: 1,
        preliminaryReward: 100,
      });
      expect((await save(yes.id)).json()).toEqual(first.json());

      const absent = await app.inject({ url, headers: other });
      expect(absent.statusCode).toBe(200);
      expect(absent.json()).toBeNull();

      const replies = await Promise.all([
        save(yes.id),
        save(no.id),
        save(no.id),
      ]);
      for (const reply of replies) expect(reply.statusCode).toBe(200);
      const replaced = await save(no.id);
      expect(replaced.json()).toMatchObject({
        id: first.json().id,
        outcomeId: no.id,
        createdAt: first.json().createdAt,
      });
      expect(
        await prisma.forecast.count({ where: { eventId: event.id } }),
      ).toBe(1);
      expect(replaced.json().outcomes).toEqual(
        expect.arrayContaining([
          {
            outcomeId: yes.id,
            votes: 0,
            coefficient: 10,
            preliminaryReward: 1000,
          },
          {
            outcomeId: no.id,
            votes: 1,
            coefficient: 1,
            preliminaryReward: 100,
          },
        ]),
      );
      expect((await app.inject({ url, headers: user })).json()).toMatchObject({
        outcomeId: no.id,
      });
    });

    it('returns the 8/2 example and recalculates both outcomes after replacement', async () => {
      const { event, yes, no, url, save } = await fixture();
      const voters = await Promise.all(
        Array.from({ length: 9 }, () => createActor('user')),
      );
      const outcomes = (
        yesVotes: number,
        noVotes: number,
        yesCoefficient: number,
        noCoefficient: number,
      ) =>
        expect.arrayContaining([
          {
            outcomeId: yes.id,
            votes: yesVotes,
            coefficient: yesCoefficient,
            preliminaryReward: Math.round(100 * yesCoefficient),
          },
          {
            outcomeId: no.id,
            votes: noVotes,
            coefficient: noCoefficient,
            preliminaryReward: Math.round(100 * noCoefficient),
          },
        ]);
      await prisma.forecast.createMany({
        data: voters.map((voter, index) => ({
          eventId: event.id,
          userId: voter.userId,
          outcomeId: index < 7 ? yes.id : no.id,
        })),
      });
      const first = await save(yes.id);
      expect(first.statusCode).toBe(200);
      expect(first.json().outcomes).toEqual(outcomes(8, 2, 1.25, 5));
      const replaced = await save(no.id);
      expect(replaced.statusCode).toBe(200);
      expect(replaced.json().outcomes).toEqual(outcomes(7, 3, 1.43, 3.33));
      expect(
        (await app.inject({ url: `${url}-quotes` })).json().outcomes,
      ).toEqual(replaced.json().outcomes);
    });

    it('rejects unauthenticated requests, foreign outcomes and closed events', async () => {
      const { event, yes, url, save } = await fixture();
      const other = await fixture();
      expect(
        (
          await app.inject({
            method: 'PUT',
            url,
            payload: { outcomeId: yes.id },
          })
        ).statusCode,
      ).toBe(401);
      expect((await save(other.yes.id)).statusCode).toBe(404);
      await prisma.event.update({
        where: { id: event.id },
        data: { status: 'awaiting_result' },
      });
      expect((await save(yes.id)).statusCode).toBe(409);
    });

    it('freezes the last forecast even when a replacement races with closing', async () => {
      const { event, yes, no, user, url, save } = await fixture();
      const admin = await createActor();
      expect((await save(yes.id)).statusCode).toBe(200);
      const [replacement, closed] = await Promise.all([
        save(no.id),
        app.inject({
          method: 'POST',
          url: `/api/events/${event.id}/close`,
          headers: admin,
          payload: { reason: 'Завершилось событие' },
        }),
      ]);
      expect(closed.statusCode).toBe(200);
      expect([200, 409]).toContain(replacement.statusCode);
      const winner = replacement.statusCode === 200 ? no.id : yes.id;
      const rows = await prisma.forecastResult.findMany({
        where: { eventId: event.id },
      });
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.voteCount).toBe(row.outcomeId === winner ? 1 : 0);
        expect(row.appliedCoefficient.toNumber()).toBe(
          row.outcomeId === winner ? 1 : 10,
        );
      }
      expect((await app.inject({ url, headers: user })).json().outcomeId).toBe(
        winner,
      );
      expect((await save(no.id)).statusCode).toBe(409);
    });

    it('rejects a request that waits for the event lock past the deadline', async () => {
      const { event, yes, save } = await fixture();
      let pending: ReturnType<typeof save> | undefined;
      await prisma.$executeRaw`UPDATE app.events SET closes_at = clock_timestamp() + interval '1 second' WHERE id = ${event.id}`;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM app.events WHERE id = ${event.id} FOR UPDATE`;
        pending = save(yes.id);
        await tx.$executeRaw`SELECT pg_sleep(1.2)`;
      });
      expect((await pending)?.statusCode).toBe(409);
      expect(
        await prisma.forecast.count({ where: { eventId: event.id } }),
      ).toBe(0);
    });
  },
);
