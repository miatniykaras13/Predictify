import { randomInt, createHmac, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';
import type { AuthConfig } from './config.js';
import { AuthError, limited, transaction } from './db.js';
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
  await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(2,hashtext($1))', [email]);
    await db.query(
      'DELETE FROM app.registration_requests WHERE expires_at<=now()',
    );
    const {
      rows: [current],
    } = await db.query(
      `SELECT *,extract(epoch FROM sent_at+interval '60 seconds'-clock_timestamp()) AS wait
FROM app.registration_requests WHERE email=$1 FOR UPDATE`,
      [email],
    );
    if (!current && !data) throw invalid();
    const name = data?.displayName ?? current.display_name;
    const { rows } = await db.query(
      'SELECT email FROM app.users WHERE email=$1 OR display_name=$2',
      [email, name],
    );
    if (rows.length) throw conflict(rows.some((row) => row.email === email));
    if (current?.wait > 0) throw limited(current.wait);
    const hash = data
      ? await argon2.hash(data.password, {
          type: argon2.argon2id,
          memoryCost: 19456,
          timeCost: 2,
          parallelism: 1,
        })
      : current.password_hash;
    let code: string;
    do {
      code = String(randomInt(1000000)).padStart(6, '0');
    } while (
      digest(config, email, code).toString('hex') === current?.code_digest
    );
    await db.query(
      `INSERT INTO app.registration_requests(email,display_name,password_hash,code_digest,expires_at)
 VALUES($1,$2,$3,$4,clock_timestamp()+interval '10 minutes')
 ON CONFLICT(email) DO UPDATE SET display_name=excluded.display_name,password_hash=excluded.password_hash,
 code_digest=excluded.code_digest,expires_at=excluded.expires_at,sent_at=excluded.sent_at,attempts=0`,
      [email, name, hash, digest(config, email, code).toString('hex')],
    );
    try {
      await config.send(email, code);
    } catch {
      throw new AuthError(
        503,
        'SERVICE_UNAVAILABLE',
        'Не удалось отправить письмо. Повторите попытку позже.',
      );
    }
  });
}
export async function confirm(config: AuthConfig, email: string, code: string) {
  try {
    const tokens = await transaction(async (db) => {
      const {
        rows: [row],
      } = await db.query(
        `SELECT * FROM app.registration_requests WHERE email=$1 AND attempts<5 AND expires_at>clock_timestamp() FOR UPDATE`,
        [email],
      );
      if (!row) return null;
      if (
        !timingSafeEqual(
          Buffer.from(row.code_digest, 'hex'),
          digest(config, email, code),
        )
      ) {
        await db.query(
          'UPDATE app.registration_requests SET attempts=attempts+1 WHERE email=$1',
          [email],
        );
        return null;
      }
      const {
        rows: [user],
      } = await db.query(
        'INSERT INTO app.users(email,display_name,password_hash) VALUES($1,$2,$3) RETURNING id',
        [email, row.display_name, row.password_hash],
      );
      await db.query('DELETE FROM app.registration_requests WHERE email=$1', [
        email,
      ]);
      return issue(db, config, user.id);
    });
    if (!tokens) throw invalid();
    return tokens;
  } catch (error) {
    if (error instanceof Error && 'constraint' in error) {
      if (error.constraint === 'users_email_key') throw conflict(true);
      if (error.constraint === 'users_display_name_key') throw conflict(false);
    }
    throw error;
  }
}
