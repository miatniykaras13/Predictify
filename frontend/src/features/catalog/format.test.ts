import { describe, expect, it } from 'vitest';
import { formatDateTime } from './format';

describe('formatDateTime', () => {
  it('formats a timestamp in the local time zone', () => {
    const value = '2026-12-23T12:34:00.000Z';
    const expected = new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(value));

    expect(formatDateTime(value)).toBe(expected);
  });

  it('returns a placeholder for an absent date', () => {
    expect(formatDateTime(null)).toBe('—');
  });
});
