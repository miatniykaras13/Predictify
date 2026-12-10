import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../shared/api/apiRequest';
import {
  describeDraftError,
  fromDateTimeInput,
  toDateTimeInput,
} from './format';

describe('draft helpers', () => {
  it('round-trips a datetime-local value through ISO', () => {
    const local = '2026-02-01T12:30';
    const iso = fromDateTimeInput(local);
    expect(iso).toBeTruthy();
    expect(toDateTimeInput(iso)).toBe(local);
  });

  it('treats empty datetime-local values as null', () => {
    expect(fromDateTimeInput('')).toBeNull();
    expect(toDateTimeInput(null)).toBe('');
  });

  it('explains authentication, permission and state problems', () => {
    expect(describeDraftError(new ApiError('http', 'HTTP 401', 401))).toContain(
      'Войдите',
    );
    expect(describeDraftError(new ApiError('http', 'HTTP 403', 403))).toContain(
      'Недостаточно прав',
    );
    expect(
      describeDraftError(
        new ApiError('http', 'HTTP 409', 409, {
          error: 'DRAFT_ALREADY_PUBLISHED',
          message: 'already',
        }),
      ),
    ).toContain('уже опубликовано');
    expect(
      describeDraftError(
        new ApiError('http', 'HTTP 409', 409, {
          error: 'CATEGORY_ARCHIVED',
          message: 'archived',
        }),
      ),
    ).toContain('архивную категорию');
    expect(describeDraftError(new Error('boom'))).toContain('Не удалось');
  });
});
