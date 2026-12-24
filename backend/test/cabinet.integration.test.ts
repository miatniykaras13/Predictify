import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { settleResults } from '../src/modules/results/settlement.js';
import {
  app,
  cleanupTestData,
  createActor,
  createCategory,
} from './harness.js';

describe.runIf(process.env.EVENTS_INTEGRATION === '1')('cabinet', () => {
  afterAll(cleanupTestData);

  it('follows every status without exposing other users', async () => {
    const admin = await createActor();
    const winner = await createActor('user');
    const loser = await createActor('user');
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

    const send = async (
      path: string,
      payload: object,
      method: 'POST' | 'PATCH' | 'PUT' = 'POST',
      headers = admin,
    ) => {
      const url = `/api/events/${event.id}${path}`;
      const res = await app.inject({ method, url, headers, payload });
      expect(res.statusCode).toBeLessThan(300);
    };
    const get = async (user: typeof winner, path: string) =>
      (
        await app.inject({
          url: `/api/users/${user.userId}/${path}`,
          headers: user,
        })
      ).json();
    const only = async (user: typeof winner) =>
      (await get(user, 'forecasts')).items[0];
    const settle = () => settleResults({ error() {} }, 500);

    expect(await get(winner, 'stats')).toEqual({
      balance: 0,
      rank: null,
      correctCount: 0,
      settledCount: 0,
      accuracy: null,
    });
    await send('/forecast', { outcomeId: yes.id }, 'PUT', winner);
    await send('/forecast', { outcomeId: no.id }, 'PUT', loser);
    expect(await only(winner)).toMatchObject({
      status: 'active',
      appliedCoefficient: 2,
      pointsAwarded: null,
    });

    const foreign = `/api/users/${winner.userId}/forecasts`;
    expect((await app.inject(foreign)).statusCode).toBe(401);
    for (const headers of [loser, admin])
      expect((await app.inject({ url: foreign, headers })).statusCode).toBe(
        403,
      );

    await send('/close', { reason: 'Приём завершён' });
    expect(await only(winner)).toMatchObject({ status: 'pending' });

    await send('/result', {
      expectedStatus: 'awaiting_result',
      expectedRevision: 0,
      outcomeId: yes.id,
      explanation: 'Итоги',
      source: 'Протокол',
    });
    expect(await only(winner)).toMatchObject({
      status: 'pending',
      pointsAwarded: null,
    });
    await settle();
    expect(await only(winner)).toMatchObject({
      status: 'correct',
      pointsAwarded: 200,
    });
    expect(await only(loser)).toMatchObject({
      status: 'incorrect',
      pointsAwarded: 0,
    });
    expect((await get(winner, 'forecasts?status=correct')).total).toBe(1);
    expect((await get(winner, 'forecasts?status=incorrect')).total).toBe(0);
    expect(await get(loser, 'stats')).toMatchObject({
      balance: 0,
      settledCount: 1,
      accuracy: 0,
    });

    await send('/result/correct', {
      expectedStatus: 'completed',
      expectedRevision: 1,
      outcomeId: no.id,
      explanation: 'Итоги',
      source: 'Протокол',
      reason: 'Ошибка',
    });
    await settle();
    expect(await get(winner, 'stats')).toMatchObject({ balance: 0 });
    expect(await get(loser, 'stats')).toMatchObject({ balance: 200 });

    await send('/cancel', {
      expectedStatus: 'completed',
      expectedRevision: 2,
      reason: 'Отмена',
    });
    expect(await only(loser)).toMatchObject({
      status: 'cancelled',
      pointsAwarded: null,
    });
    expect(await get(loser, 'stats')).toMatchObject({
      balance: 0,
      settledCount: 0,
      accuracy: null,
    });
  });
});
