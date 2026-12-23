import type { EventModel } from '../generated/prisma/models.js';
import type { Actor } from './auth/sessions.js';
import { HttpError } from './http/errors.js';

export function requireAdmin(actor: Actor): void {
  if (actor.role !== 'admin')
    throw new HttpError(403, 'FORBIDDEN', 'Требуются права администратора.');
}

/**
 * Until #8 supplies moderator_categories, only administrators have
 * category-wide access.
 */
export async function canManageCategory(
  actor: Actor,
  categoryId: number,
): Promise<boolean> {
  void categoryId; // #8 will plug in the moderator_categories lookup here.
  return actor.role === 'admin';
}

export function canManageEvent(
  actor: Actor,
  event: Pick<EventModel, 'authorId'>,
): boolean {
  return (
    actor.role === 'admin' ||
    (actor.role === 'moderator' && actor.userId === event.authorId)
  );
}
