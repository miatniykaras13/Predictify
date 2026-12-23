import { afterEach, expect, it, vi } from 'vitest';
import { session } from '../auth/session';
import { countDrafts, getCategories } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('loads every category page and forwards cancellation', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: [{ id: 1 }], total: 2 }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 2 }], total: 2 }));
  vi.stubGlobal('fetch', fetchMock);
  const { signal } = new AbortController();
  expect(await getCategories(signal)).toEqual([{ id: 1 }, { id: 2 }]);
  expect(fetchMock).toHaveBeenLastCalledWith(
    expect.stringContaining('/categories?limit=100&offset=1'),
    expect.objectContaining({ signal }),
  );
});

it('requests the draft total before archiving without changing the category', async () => {
  const request = vi
    .spyOn(session, 'request')
    .mockResolvedValue({ items: [{ id: 1 }], total: 12 });
  expect(await countDrafts(7)).toBe(12);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    '/events?scope=managed&status=draft&categoryId=7&limit=1',
  );
});
