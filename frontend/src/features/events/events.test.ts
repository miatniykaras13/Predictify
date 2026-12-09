import { describe, expect, it } from 'vitest';
import { ApiError } from '../../shared/api/apiRequest';
import { buildEventsQuery, isEventStatus } from './api';
import {
  describeEventError,
  eventStatusLabels,
  formatEventDate,
  safeHttpUrl,
} from './format';

describe('event catalog helpers', () => {
  it('builds a query string only from meaningful filters', () => {
    expect(buildEventsQuery({})).toBe('');

    const query = buildEventsQuery({
      query: '  матч  ',
      categoryId: '12',
      status: 'open',
      limit: 20,
      offset: 40,
    });
    const params = new URLSearchParams(query.slice(1));
    expect(params.get('query')).toBe('матч');
    expect(params.get('categoryId')).toBe('12');
    expect(params.get('status')).toBe('open');
    expect(params.get('limit')).toBe('20');
    expect(params.get('offset')).toBe('40');

    expect(buildEventsQuery({ status: '' })).toBe('');
  });

  it('accepts only public event states', () => {
    expect(isEventStatus('open')).toBe(true);
    expect(isEventStatus('completed')).toBe(true);
    expect(isEventStatus('draft')).toBe(false);
    expect(isEventStatus('unknown')).toBe(false);
  });

  it('labels every public state', () => {
    expect(eventStatusLabels.open).toContain('прогноз');
    expect(eventStatusLabels.cancelled).toBe('Отменено');
  });

  it('formats dates with a time zone and handles invalid values', () => {
    const formatted = formatEventDate('2026-01-20T12:00:00.000Z');
    expect(formatted).toContain('2026');
    expect(formatted).toContain(':');
    expect(formatEventDate('not-a-date')).toBe('—');
  });

  it('allows only http and https sources', () => {
    expect(safeHttpUrl('https://example.test/result')).toBe(
      'https://example.test/result',
    );
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
  });

  it('explains missing and failed event loads', () => {
    expect(describeEventError(new ApiError('http', 'HTTP 404', 404))).toContain(
      'не найдено',
    );
    expect(describeEventError(new Error('boom'))).toContain(
      'Не удалось загрузить',
    );
  });
});
