import { session } from '../auth/session';

export type Forecast = {
  outcome: { id: number; name: string };
  updatedAt: string;
};

type Quote = {
  outcomeId: number;
  coefficient: number;
  preliminaryReward: number;
};

export const getForecast = (eventId: number, signal: AbortSignal) =>
  session.request<Forecast | null>(`/events/${eventId}/forecast`, { signal });

export const getForecastQuotes = (eventId: number, signal: AbortSignal) =>
  session.request<{ closesAt: string; outcomes: Quote[] }>(
    `/events/${eventId}/forecast-quotes`,
    { signal },
  );

export const saveForecast = (eventId: number, outcomeId: number) =>
  session.request<Forecast>(`/events/${eventId}/forecast`, {
    method: 'PUT',
    json: { outcomeId },
  });
