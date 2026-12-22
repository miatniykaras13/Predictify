import { prisma } from '../db/prisma.js';
import { createHash } from 'node:crypto';

export class AuthError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export function limited(seconds: number) {
  return new AuthError(
    429,
    'TOO_MANY_REQUESTS',
    'Повторите попытку позже.',
    Math.max(1, Math.ceil(seconds)),
  );
}

// Serialize each rolling window across API instances. Count attempts even on failed verification.
export async function limit(
  action: 'recover' | 'reset' | 'send' | 'verify' | 'login' | 'refresh',
  ip: string,
  email?: string,
) {
  const [ipMax, emailMax] = {
    recover: [30, 5],
    reset: [150, 25],
    send: [30, 5],
    verify: [150, 25],
    login: [150, 30],
    refresh: [600, 0],
  }[action] as [number, number];
  const hour = 3600000;
  await prisma.$transaction(async (db) => {
    await db.authAttempt.deleteMany({
      where: { at: { lte: new Date(Date.now() - hour) } },
    });
    async function record(key: string, max: number) {
      const bucket =
        action + ':' + createHash('sha256').update(key).digest('hex');
      await db.$executeRaw`SELECT pg_advisory_xact_lock(1,hashtext(${bucket}))`;
      const now = Date.now();
      const stats = await db.authAttempt.aggregate({
        where: { bucket, at: { gt: new Date(now - hour) } },
        _max: { at: true },
        _count: true,
        _min: { at: true },
      });
      if (stats._count >= max && stats._min.at)
        throw limited((stats._min.at.getTime() + hour - now) / 1000);
      if (action === 'recover' && key.startsWith('email:') && stats._max.at) {
        const remaining = stats._max.at.getTime() + 60000 - now;
        if (remaining > 0) throw limited(remaining / 1000);
      }
      await db.authAttempt.create({ data: { bucket } });
    }
    await record('ip:' + ip, ipMax);
    if (email) await record('email:' + email, emailMax);
  });
}
