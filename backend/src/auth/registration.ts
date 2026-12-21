import { randomInt, createHmac, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';
import type { AuthConfig } from './config.js';
import { AuthError, limited } from './db.js';
import { prisma } from '../db/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import { issue } from './sessions.js';

const invalid = () =>
  new AuthError(
    400,
    'INVALID_CODE',
    'Код недействителен. Запросите новый код.',
  );
function conflict(email: boolean) {
  return email
    ? new AuthError(
        409,
        'EMAIL_ALREADY_EXISTS',
        'Эта почта уже зарегистрирована.',
      )
    : new AuthError(
        409,
        'DISPLAY_NAME_ALREADY_EXISTS',
        'Публичное имя занято. Выберите другое имя.',
      );
}
function digest(config: AuthConfig, email: string, code: string) {
  return createHmac('sha256', config.code)
    .update('register:' + email + ':' + code)
    .digest();
}
export async function sendCode(
  config: AuthConfig,
  email: string,
  data?: { displayName: string; password: string },
) {
  await prisma.$transaction(
    async (db) => {
      // Lock even when no request exists yet. Confirmation takes the same lock.
      await db.$executeRaw`SELECT pg_advisory_xact_lock(2,hashtext(${email}))`;
      await db.registrationRequest.deleteMany({
        where: { expiresAt: { lte: new Date() } },
      });
      const current = await db.registrationRequest.findUnique({
        where: { email },
      });
      const displayName = data?.displayName ?? current?.displayName;
      if (!displayName) throw invalid();
      const users = await db.user.findMany({
        where: { OR: [{ email }, { displayName }] },
        select: { email: true },
      });
      if (users.length)
        throw conflict(users.some((user) => user.email === email));
      if (current) {
        const wait = (current.sentAt.getTime() + 60000 - Date.now()) / 1000;
        if (wait > 0) throw limited(wait);
      }
      const hash = data
        ? await argon2.hash(data.password, {
            type: argon2.argon2id,
            memoryCost: 19456,
            timeCost: 2,
            parallelism: 1,
          })
        : current?.passwordHash;
      if (!hash) throw invalid();
      let code: string;
      do {
        code = String(randomInt(1000000)).padStart(6, '0');
      } while (
        digest(config, email, code).toString('hex') === current?.codeDigest
      );
      const sentAt = new Date();
      const request = {
        displayName,
        passwordHash: hash,
        codeDigest: digest(config, email, code).toString('hex'),
        sentAt,
        expiresAt: new Date(sentAt.getTime() + 600000),
        attempts: 0,
      };
      await db.registrationRequest.upsert({
        where: { email },
        create: { email, ...request },
        update: request,
      });
      try {
        await config.send(email, code);
      } catch {
        throw new AuthError(
          503,
          'SERVICE_UNAVAILABLE',
          'Не удалось отправить письмо. Повторите попытку позже.',
        );
      }
    },
    { timeout: 30000 },
  );
}
export async function confirm(config: AuthConfig, email: string, code: string) {
  try {
    const tokens = await prisma.$transaction(async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(2,hashtext(${email}))`;
      const row = await db.registrationRequest.findUnique({
        where: { email, attempts: { lt: 5 }, expiresAt: { gt: new Date() } },
      });
      if (!row) return null;
      if (
        !timingSafeEqual(
          Buffer.from(row.codeDigest, 'hex'),
          digest(config, email, code),
        )
      ) {
        await db.registrationRequest.update({
          where: { email },
          data: { attempts: { increment: 1 } },
        });
        return null;
      }
      const user = await db.user.create({
        data: {
          email,
          displayName: row.displayName,
          passwordHash: row.passwordHash,
        },
        select: { id: true },
      });
      await db.registrationRequest.delete({ where: { email } });
      return issue(db, config, user.id);
    });
    if (!tokens) throw invalid();
    return tokens;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      error.meta?.modelName === 'User'
    ) {
      throw conflict(
        !!(await prisma.user.findUnique({
          where: { email },
          select: { id: true },
        })),
      );
    }
    throw error;
  }
}
