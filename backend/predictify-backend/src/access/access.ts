import type { FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { requireSession } from '../auth/sessions.js';
import { pool } from '../db/pool.js';
import { HttpError } from '../http/errors.js';

export type Role = 'user' | 'moderator' | 'admin';

export type Actor = {
  userId: string;
  role: Role;
};

/**
 * Temporary access boundary for the event modules.
 *
 * Issue #8 (roles, assignments and audit) is not implemented yet, so the
 * default adapter reads the current role from `app.users`. Replace this
 * interface implementation with the shared access module from #8.
 */
export interface AccessControl {
  requireAdmin(request: FastifyRequest): Promise<Actor>;
}

export function createPgAccess(db: Pick<Pool, 'query'> = pool): AccessControl {
  return {
    async requireAdmin(request) {
      const { userId } = await requireSession(request);
      const result = await db.query<{ role: Role }>(
        'SELECT role FROM app.users WHERE id = $1',
        [userId],
      );
      const role = result.rows[0]?.role;
      if (role !== 'admin') {
        throw new HttpError(403, 'FORBIDDEN', 'Administrator role required');
      }
      return { userId, role };
    },
  };
}
