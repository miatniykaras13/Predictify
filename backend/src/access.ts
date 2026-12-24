import type { Actor } from './auth/sessions.js';
import { HttpError } from './http/errors.js';

export function requireAdmin(actor: Actor): void {
  if (actor.role !== 'admin')
    throw new HttpError(403, 'FORBIDDEN', 'Требуются права администратора.');
}

export function requireCategoryAccess(actor: Actor, categoryId: number) {
  if (
    actor.role === 'admin' ||
    (actor.role === 'moderator' && actor.categoryIds.includes(categoryId))
  )
    return;
  throw new HttpError(403, 'FORBIDDEN', 'Нет доступа к этой категории.');
}

export function requireOwner(actor: Actor, userId: number): void {
  if (actor.userId !== userId)
    throw new HttpError(403, 'FORBIDDEN', 'Доступны только свои данные.');
}
