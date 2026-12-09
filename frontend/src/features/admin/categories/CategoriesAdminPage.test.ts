import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../shared/api/apiRequest';
import { describeCategoryError } from './CategoriesAdminPage';

describe('describeCategoryError', () => {
  it('asks an unauthenticated visitor to sign in', () => {
    expect(
      describeCategoryError(new ApiError('http', 'HTTP 401', 401), 'загрузить'),
    ).toContain('Войдите');
  });

  it('explains missing administrator rights', () => {
    expect(
      describeCategoryError(new ApiError('http', 'HTTP 403', 403), 'создать'),
    ).toContain('только администратору');
  });

  it('explains a name or relation conflict', () => {
    expect(
      describeCategoryError(new ApiError('http', 'HTTP 409', 409), 'удалить'),
    ).toContain('уже существует или связана');
  });

  it('explains validation, missing category and network errors', () => {
    expect(
      describeCategoryError(new ApiError('http', 'HTTP 400', 400), 'создать'),
    ).toContain('Проверьте');
    expect(
      describeCategoryError(new ApiError('http', 'HTTP 404', 404), 'изменить'),
    ).toContain('не найдена');
    expect(
      describeCategoryError(new ApiError('network', 'Нет сети'), 'создать'),
    ).toBe('Нет сети');
  });

  it('falls back to a generic message', () => {
    expect(describeCategoryError(new Error('boom'), 'создать')).toBe(
      'Не удалось создать. Повторите попытку.',
    );
  });
});
