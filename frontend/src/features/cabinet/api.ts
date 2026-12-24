import { session } from '../auth/session';

export type Stats = {
  balance: number;
  rank: number | null;
  correctCount: number;
  settledCount: number;
  accuracy: number | null;
};

export const statusLabels = {
  active: 'Активный',
  pending: 'Ожидает результата',
  correct: 'Верный',
  incorrect: 'Неверный',
  cancelled: 'Отменён',
};
export type HistoryStatus = keyof typeof statusLabels;

export type HistoryItem = {
  forecastId: number;
  updatedAt: string;
  eventId: number;
  question: string | null;
  eventStatus: string;
  status: HistoryStatus;
  outcome: { id: number; name: string };
  appliedCoefficient: number;
  result: { outcomeId: number | null; reason: string | null } | null;
  pointsAwarded: number | null;
};

export const getStats = (path: string, signal: AbortSignal) =>
  session.request<Stats>(`${path}/stats`, { signal });

export function getHistory(
  path: string,
  status: HistoryStatus | '',
  offset: number,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ limit: '20', offset: String(offset) });
  if (status) query.set('status', status);
  return session.request<{ items: HistoryItem[]; total: number }>(
    `${path}/forecasts?${query}`,
    { signal },
  );
}
