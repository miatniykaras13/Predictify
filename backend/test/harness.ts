import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db/prisma.js';
import { testConfig } from './config.js';

export const config = testConfig();
export const app = buildApp(config);

const actorIds: number[] = [];
const categoryIds: number[] = [];
export async function createCategory(name: string) {
  const category = await prisma.category.create({
    data: { name, normalizedName: name.toLowerCase() },
  });
  categoryIds.push(category.id);
  return category;
}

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
  actorIds.push(user.id);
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
  const actors = { in: actorIds };
  const created = await prisma.auditLog.findMany({
    where: { actorUserId: actors, action: 'category.created' },
    select: { targetId: true },
  });
  await prisma.auditLog.deleteMany({ where: { actorUserId: actors } });
  const events = await prisma.event.findMany({
    where: { authorId: actors },
    select: { id: true },
  });
  const eventId = { in: events.map(({ id }) => id) };
  await prisma.$transaction([
    prisma.auditLog.deleteMany({
      where: { targetType: 'event', targetId: eventId },
    }),
    prisma.event.updateMany({
      where: { id: eventId, currentVersionId: { not: null } },
      data: { status: 'awaiting_result', currentVersionId: null },
    }),
    prisma.forecastAward.deleteMany({ where: { eventId } }),
    prisma.resultRevision.deleteMany({ where: { eventId } }),
    prisma.resultVersion.deleteMany({ where: { eventId } }),
    prisma.event.deleteMany({ where: { id: eventId } }),
  ]);
  await prisma.moderatorCategory.deleteMany({ where: { userId: actors } });
  await prisma.category.deleteMany({
    where: {
      id: { in: [...created.map((row) => row.targetId), ...categoryIds] },
    },
  });
  await prisma.session.deleteMany({ where: { userId: actors } });
  await prisma.user.deleteMany({ where: { id: actors } });
  await app.close();
  await prisma.$disconnect();
}
