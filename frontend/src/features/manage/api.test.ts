import { describe, expect, it, vi } from 'vitest';
import { session } from '../auth/session';
import { getEventHistory } from './api';

vi.mock('../auth/session', () => ({
  session: { request: vi.fn() },
}));

describe('getEventHistory', () => {
  it('requests a page from the event history endpoint', async () => {
    const signal = new AbortController().signal;
    const page = { items: [], total: 40 };
    vi.mocked(session.request).mockResolvedValueOnce(page);

    await expect(getEventHistory(42, 20, 20, signal)).resolves.toEqual(page);
    expect(session.request).toHaveBeenCalledWith(
      '/events/42/history?limit=20&offset=20',
      { signal },
    );
  });

  it('passes a request error to the editor', async () => {
    const error = new Error('История недоступна');
    vi.mocked(session.request).mockRejectedValueOnce(error);

    await expect(getEventHistory(42, 20, 0)).rejects.toBe(error);
  });
});
