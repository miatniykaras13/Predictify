import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';
import type { AuthConfig } from './config.js';
import { prisma } from '../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuthError } from './db.js';

export async function change(
  db: Prisma.TransactionClient,
  userId: number,
  password: string,
  keep?: string,
) {
  const passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
  await db.user.update({ where: { id: userId }, data: { passwordHash } });
  await db.passwordRecovery.deleteMany({ where: { userId } });
  await db.session.updateMany({
    where: { userId, revokedAt: null, ...(keep ? { id: { not: keep } } : {}) },
    data: { revokedAt: new Date() },
  });
}

function digest(config: AuthConfig, email: string, code: string) {
  return createHmac('sha256', config.code)
    .update('recover:' + email + ':' + code)
    .digest();
}
async function lock(db: Prisma.TransactionClient, email: string) {
  await db.$executeRaw`SELECT 1 FROM app.users WHERE email=${email} FOR UPDATE`;
  return db.user.findUnique({
    where: { email },
    select: { id: true, recovery: true },
  });
}
export async function requestCode(config: AuthConfig, email: string) {
  return prisma.$transaction(async (db) => {
    const user = await lock(db, email);
    await db.passwordRecovery.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
    if (!user) return;
    let code, codeDigest;
    do {
      code = String(randomInt(1000000)).padStart(6, '0');
      codeDigest = digest(config, email, code).toString('hex');
    } while (codeDigest === user.recovery?.codeDigest);
    const data = {
      codeDigest,
      expiresAt: new Date(Date.now() + 600000),
      attempts: 0,
    };
    await db.passwordRecovery.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...data },
      update: data,
    });
    return code;
  });
}
export async function reset(
  config: AuthConfig,
  email: string,
  code: string,
  password: string,
) {
  const ok = await prisma.$transaction(async (db) => {
    const user = await lock(db, email);
    const row = user?.recovery;
    if (
      !user ||
      !row ||
      row.expiresAt.getTime() <= Date.now() ||
      row.attempts >= 5
    )
      return false;
    if (
      !timingSafeEqual(
        digest(config, email, code),
        Buffer.from(row.codeDigest, 'hex'),
      )
    ) {
      await db.passwordRecovery.update({
        where: { userId: user.id },
        data: { attempts: { increment: 1 } },
      });
      return false;
    }
    await change(db, user.id, password);
    return true;
  });
  if (!ok)
    throw new AuthError(
      400,
      'INVALID_CODE',
      'Код недействителен. Проверьте код или запросите новый.',
    );
}
