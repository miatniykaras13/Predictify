import { apiRequest } from '../../shared/api/apiRequest';
import { session } from '../auth/session';

type Score = { points: number; correctCount: number };

export type Rank = Score & { rank: number | null };
export type RankedUser = Score & {
  rank: number;
  user: { id: number; displayName: string; avatarUrl: string | null };
};
export type Leaderboard = { items: RankedUser[]; total: number };

export function getLeaderboard(
  {
    categoryId,
    limit,
    offset,
  }: { categoryId: number | undefined; limit: number; offset: number },
  signal: AbortSignal,
) {
  const query = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  if (categoryId !== undefined) query.set('categoryId', String(categoryId));
  return apiRequest<Leaderboard>(`/leaderboard?${query}`, { signal });
}

export function getMyRank(categoryId: number | undefined, signal: AbortSignal) {
  const query = categoryId === undefined ? '' : `?categoryId=${categoryId}`;
  return session.request<Rank>(`/leaderboard/me${query}`, { signal });
}
