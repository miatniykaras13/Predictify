import { afterEach, expect, it, vi } from 'vitest';
import { session } from '../auth/session';
import { getHistory } from './api';

afterEach(() => vi.restoreAllMocks());

it('builds history queries with and without a status', async () => {
  const request = vi.spyOn(session, 'request').mockResolvedValue({});
  const { signal } = new AbortController();
  await getHistory('/users/1', '', 0, signal);
  await getHistory('/users/1', 'correct', 20, signal);
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/users/1/forecasts?limit=20&offset=0',
    '/users/1/forecasts?limit=20&offset=20&status=correct',
  ]);
});
