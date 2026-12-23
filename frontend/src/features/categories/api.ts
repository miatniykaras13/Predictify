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

export const getCategories = () => apiRequest<Category[]>('/categories');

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
    if (code === 'CATEGORY_EXISTS')
      return 'Категория с таким названием уже существует.';
    if (error.status === 409)
      return 'Нельзя удалить категорию со связанными событиями.';
    if (code === 'VALIDATION_ERROR') return 'Проверьте заполнение полей.';
    if (error.status === 404) return 'Категория не найдена.';
  }
  return 'Не удалось выполнить действие. Повторите попытку.';
}
