import { createHash, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { Prisma } from '../../generated/prisma/client.js';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthConfig } from './config.js';
import { AuthError } from './db.js';
import { prisma } from '../db/prisma.js';

declare module 'fastify' {
  interface FastifyInstance {
    auth: AuthConfig;
  }
}

const issuer = 'predictify',
  audience = 'predictify-web';
const lifetime = { access: 900, refresh: 30 * 86400 };
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
export const unauthenticated = () =>
  new AuthError(401, 'UNAUTHENTICATED', 'Войдите снова.');
const claims = z.object({
  sid: z.uuid(),
  jti: z.uuid(),
  sub: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int32()),
  exp: z.number(),
});

async function read(
  config: AuthConfig,
  type: keyof typeof lifetime,
  token: string,
) {
  try {
    const { payload } = await jwtVerify(token, config[type], {
      issuer,
      audience,
      algorithms: ['HS256'],
    });
    if (payload.type !== type) return null;
    return claims.parse(payload);
  } catch {
    return null;
  }
}

export async function issue(
  db: Prisma.TransactionClient,
  config: AuthConfig,
  userId: number,
  sessionId?: string,
) {
  const sid = sessionId ?? randomUUID();
  const now = Math.floor(Date.now() / 1000);
  function sign(type: keyof typeof lifetime) {
    return new SignJWT({ type, sid })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(userId))
      .setIssuer(issuer)
      .setAudience(audience)
      .setJti(randomUUID())
      .setIssuedAt(now)
      .setExpirationTime(now + lifetime[type])
      .sign(config[type]);
  }
  const refresh = await sign('refresh');
  const data = {
    refreshTokenHash: digest(refresh),
    expiresAt: new Date((now + lifetime.refresh) * 1000),
  };
  if (sessionId) await db.session.update({ where: { id: sid, userId }, data });
  else await db.session.create({ data: { id: sid, userId, ...data } });
  return {
    refresh,
    body: {
      accessToken: await sign('access'),
      expiresIn: lifetime.access,
      userId,
    },
  };
}

export async function rotate(
  config: AuthConfig,
  token: string | undefined,
  logout = false,
) {
  const parsed = token && (await read(config, 'refresh', token));
  if (!parsed) return null;
  const { sid, sub } = parsed;
  return prisma.$transaction(async (db) => {
    await db.$executeRaw`SELECT 1 FROM app.sessions WHERE id=${sid}::uuid FOR UPDATE`;
    const row = await db.session.findUnique({
      where: {
        id: sid,
        userId: sub,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { refreshTokenHash: true },
    });
    if (!row) return null;
    if (logout || row.refreshTokenHash !== digest(token)) {
      await db.session.update({
        where: { id: sid },
        data: { revokedAt: new Date() },
      });
      return null;
    }
    return issue(db, config, sub, sid);
  });
}

export interface Actor {
  categoryIds: number[];
  userId: number;
  sessionId: string;
  role: 'user' | 'moderator' | 'admin';
}
export async function getOptionalActor(
  request: FastifyRequest,
  db: Prisma.TransactionClient = prisma,
  lockUser = false,
): Promise<Actor | null> {
  const header = request.headers.authorization;
  if (header === undefined) return null;
  const token = /^Bearer (\S+)$/i.exec(header)?.[1];
  const parsed = token && (await read(request.server.auth, 'access', token));
  if (!parsed) throw unauthenticated();
  if (lockUser)
    await db.$executeRaw`SELECT id FROM app.users WHERE id = ${parsed.sub} FOR UPDATE`;
  const session = await db.session.findUnique({
    where: {
      id: parsed.sid,
      userId: parsed.sub,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: {
      user: {
        select: {
          role: true,
          assignments: {
            select: { categoryId: true },
            orderBy: { categoryId: 'asc' },
          },
        },
      },
    },
  });
  if (!session) throw unauthenticated();
  const role = z.enum(['user', 'moderator', 'admin']).parse(session.user.role);
  return {
    userId: parsed.sub,
    sessionId: parsed.sid,
    role,
    categoryIds:
      role === 'moderator'
        ? session.user.assignments.map((a) => a.categoryId)
        : [],
  };
}
export async function requireActor(
  request: FastifyRequest,
  db?: Prisma.TransactionClient,
  options?: { lockUser: boolean },
) {
  const actor = await getOptionalActor(request, db, options?.lockUser);
  if (!actor) throw unauthenticated();
  return actor;
}
