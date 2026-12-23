import { ApiError, apiRequest } from '../../shared/api/apiRequest';
import { session } from '../auth/session';

export type Category = {
  id: number;
  name: string;
  description: string | null;
  archivedAt: string | null;
};

export type CategoryInput = {
  name?: string;
  description?: string | null;
  archived?: boolean;
};

export async function getCategories(signal: AbortSignal) {
  const categories: Category[] = [];
  while (true) {
    const params = new URLSearchParams({
      limit: '100',
      offset: String(categories.length),
    });
    const { items, total } = await apiRequest<{
      items: Category[];
      total: number;
    }>(`/categories?${params}`, { signal });
    categories.push(...items);
    if (!items.length || categories.length >= total) return categories;
  }
}

export async function countDrafts(categoryId: number) {
  const params = new URLSearchParams({
    scope: 'managed',
    status: 'draft',
    categoryId: String(categoryId),
    limit: '1',
  });
  const { total } = await session.request<{ total: number }>(
    `/events?${params}`,
  );
  return total;
}

export const createCategory = (json: CategoryInput) =>
  session.request<Category>('/categories', { method: 'POST', json });

export const updateCategory = (id: number, json: CategoryInput) =>
  session.request<Category>(`/categories/${id}`, { method: 'PATCH', json });

export const removeCategory = (id: number) =>
  session.request<void>(`/categories/${id}`, { method: 'DELETE' });

export function describeCategoryError(error: unknown): string {
  if (error instanceof ApiError) {
    const code =
      error.details && typeof error.details === 'object'
        ? (error.details as { error?: unknown }).error
        : undefined;
    if (error.status === 401) return 'Войдите снова.';
    if (error.status === 403)
      return 'Недостаточно прав: нужны права администратора.';
    if (
      error.status === 409 &&
      error.details &&
      typeof error.details === 'object' &&
      'message' in error.details &&
      typeof error.details.message === 'string'
    )
      return error.details.message;
    if (code === 'VALIDATION_ERROR') return 'Проверьте заполнение полей.';
    if (error.status === 404) return 'Категория не найдена.';
  }
  return 'Не удалось выполнить действие. Повторите попытку.';
}
