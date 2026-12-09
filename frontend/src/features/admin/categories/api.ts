import { session } from '../../auth/session';

export type Category = {
  id: string;
  name: string;
  description: string | null;
  archived: boolean;
};

export function listCategories() {
  return session.request<{ items: Category[] }>('/admin/categories');
}

export function createCategory(input: {
  name: string;
  description: string | null;
}) {
  return session.request<Category>('/admin/categories', {
    method: 'POST',
    json: input,
  });
}

export function updateCategory(
  categoryId: string,
  changes: { name?: string; description?: string | null },
) {
  return session.request<Category>(
    `/admin/categories/${encodeURIComponent(categoryId)}`,
    { method: 'PATCH', json: changes },
  );
}

export function archiveCategory(categoryId: string, reason: string) {
  return session.request<Category>(
    `/admin/categories/${encodeURIComponent(categoryId)}/archive`,
    { method: 'POST', json: { reason } },
  );
}

export function restoreCategory(categoryId: string, reason: string) {
  return session.request<Category>(
    `/admin/categories/${encodeURIComponent(categoryId)}/restore`,
    { method: 'POST', json: { reason } },
  );
}

export function deleteCategory(categoryId: string) {
  return session.request<void>(
    `/admin/categories/${encodeURIComponent(categoryId)}`,
    { method: 'DELETE' },
  );
}
