import { createHash, randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { PoolClient } from 'pg';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthConfig } from './config.js';
import { AuthError, transaction } from './db.js';
import { pool } from '../db/pool.js';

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
  db: PoolClient,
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
  const values = [sid, userId, digest(refresh), now + lifetime.refresh];
  await db.query(
    sessionId
      ? 'UPDATE app.sessions SET refresh_token_hash=$3,expires_at=to_timestamp($4) WHERE id=$1 AND user_id=$2'
      : 'INSERT INTO app.sessions(id,user_id,refresh_token_hash,expires_at) VALUES($1,$2,$3,to_timestamp($4))',
    values,
  );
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
  return transaction(async (db) => {
    const {
      rows: [row],
    } = await db.query(
      `SELECT refresh_token_hash FROM app.sessions WHERE id=$1 AND user_id=$2
AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`,
      [sid, sub],
    );
    if (!row) return null;
    if (logout || row.refresh_token_hash !== digest(token)) {
      await db.query(
        'UPDATE app.sessions SET revoked_at=clock_timestamp() WHERE id=$1',
        [sid],
      );
      return null;
    }
    return issue(db, config, sub, sid);
  });
}

export interface Actor {
  userId: number;
  sessionId: string;
  role: 'user' | 'moderator' | 'admin';
}
export async function getOptionalActor(
  request: FastifyRequest,
  db: PoolClient | typeof pool = pool,
): Promise<Actor | null> {
  const header = request.headers.authorization;
  if (header === undefined) return null;
  const token = /^Bearer (\S+)$/i.exec(header)?.[1];
  const parsed = token && (await read(request.server.auth, 'access', token));
  if (!parsed) throw unauthenticated();
  const {
    rows: [actor],
  } = await db.query<Actor>(
    `SELECT u.id AS "userId", s.id AS "sessionId",u.role
FROM app.sessions s JOIN app.users u ON u.id=s.user_id WHERE s.id=$1 AND u.id=$2
AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()`,
    [parsed.sid, parsed.sub],
  );
  if (!actor) throw unauthenticated();
  return actor;
}
export async function requireActor(request: FastifyRequest, db?: PoolClient) {
  const actor = await getOptionalActor(request, db);
  if (!actor) throw unauthenticated();
  return actor;
}
