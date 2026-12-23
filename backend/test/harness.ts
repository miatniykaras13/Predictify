import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { testConfig } from './config.js';

export const config = testConfig();
export const app = buildApp(config);

export async function createActor(
  role: 'user' | 'moderator' | 'admin' = 'admin',
) {
  const tag = randomUUID();
  const user = await prisma.user.create({
    data: {
      email: `${tag}@example.com`,
      displayName: tag,
      passwordHash: 'test',
      role,
    },
  });
  const sid = randomUUID();
  const token = await new SignJWT({ type: 'access', sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuer('predictify')
    .setAudience('predictify-web')
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(config.access);
  await prisma.session.create({
    data: {
      id: sid,
      userId: user.id,
      refreshTokenHash: 'test',
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return { userId: user.id, authorization: 'Bearer ' + token };
}

export async function cleanupTestData() {
  await prisma.auditLog.deleteMany();
  await prisma.event.deleteMany();
  await prisma.category.deleteMany();
  await prisma.session.deleteMany();
  await prisma.user.deleteMany();
  await app.close();
  await prisma.$disconnect();
}
