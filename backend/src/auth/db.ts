import type { PoolClient } from 'pg';
import { pool } from '../db/pool.js';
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

export async function transaction<T>(work: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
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
  action: 'send' | 'verify' | 'login' | 'refresh',
  ip: string,
  email?: string,
) {
  const [ipMax, emailMax] = {
    send: [30, 5],
    verify: [150, 25],
    login: [150, 30],
    refresh: [600, 0],
  }[action] as [number, number];
  await transaction(async (db) => {
    await db.query(
      "DELETE FROM app.auth_attempts WHERE at <= now()-interval '1 hour'",
    );
    async function record(key: string, max: number) {
      const bucket =
        action + ':' + createHash('sha256').update(key).digest('hex');
      await db.query('SELECT pg_advisory_xact_lock(1,hashtext($1))', [bucket]);
      const {
        rows: [row],
      } = await db.query(
        `SELECT count(*) AS total, extract(epoch FROM min(at)+interval '1 hour'-clock_timestamp()) AS wait
 FROM app.auth_attempts WHERE bucket=$1 AND at>clock_timestamp()-interval '1 hour'`,
        [bucket],
      );
      if (Number(row.total) >= max) throw limited(Number(row.wait));
      await db.query('INSERT INTO app.auth_attempts(bucket) VALUES($1)', [
        bucket,
      ]);
    }
    await record('ip:' + ip, ipMax);
    if (email) await record('email:' + email, emailMax);
  });
}
