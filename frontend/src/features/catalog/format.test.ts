import { describe, expect, it } from 'vitest';
import { formatDateTime } from './format';

describe('formatDateTime', () => {
  it('formats a timestamp in the local time zone', () => {
    const localDate = new Date(2026, 11, 23, 12, 34);
    const formatted = formatDateTime(localDate.toISOString());
    expect(formatted).toContain('23 дек');
    expect(formatted).toContain('2026');
    expect(formatted).toContain('12:34');
    const zone = new Intl.DateTimeFormat('ru-RU', { timeZoneName: 'short' })
      .formatToParts(localDate)
      .find((part) => part.type === 'timeZoneName');
    expect(formatted).toContain(zone?.value);
  });

  it('returns a placeholder for an absent date', () => {
    expect(formatDateTime(null)).toBe('—');
  });
});
