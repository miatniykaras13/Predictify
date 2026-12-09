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
 * default adapter reads the current role from `app.users`. Category
 * assignments are not checked: any moderator can work with any category until
 * the shared access module from #8 is available. Replace this interface
 * implementation with that module.
 */
export interface AccessControl {
  requireAdmin(request: FastifyRequest): Promise<Actor>;
  requireModerator(request: FastifyRequest): Promise<Actor>;
}

export function createPgAccess(db: Pick<Pool, 'query'> = pool): AccessControl {
  async function actor(request: FastifyRequest): Promise<Actor> {
    const { userId } = await requireSession(request);
    const result = await db.query<{ role: Role }>(
      'SELECT role FROM app.users WHERE id = $1',
      [userId],
    );
    const role = result.rows[0]?.role;
    if (role !== 'user' && role !== 'moderator' && role !== 'admin') {
      throw new HttpError(403, 'FORBIDDEN', 'Active account required');
    }
    return { userId, role };
  }

  return {
    async requireAdmin(request) {
      const current = await actor(request);
      if (current.role !== 'admin') {
        throw new HttpError(403, 'FORBIDDEN', 'Administrator role required');
      }
      return current;
    },

    async requireModerator(request) {
      const current = await actor(request);
      if (current.role !== 'moderator' && current.role !== 'admin') {
        throw new HttpError(403, 'FORBIDDEN', 'Moderator role required');
      }
      return current;
    },
  };
}
