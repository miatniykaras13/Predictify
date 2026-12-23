import type { Actor } from './auth/sessions.js';
import { HttpError } from './http/errors.js';

export function requireAdmin(actor: Actor): void {
  if (actor.role !== 'admin')
    throw new HttpError(403, 'FORBIDDEN', 'Требуются права администратора.');
}
