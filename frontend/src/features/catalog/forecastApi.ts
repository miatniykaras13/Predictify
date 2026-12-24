import { apiRequest } from '../../shared/api/apiRequest';
import { session } from '../auth/session';

export type Forecast = {
  outcome: { id: number; name: string };
  updatedAt: string;
};

type Quote = {
  outcomeId: number;
  votes: number;
  coefficient: number;
  preliminaryReward: number;
};

export type ForecastQuotes = { closesAt: string; outcomes: Quote[] };

export const getForecast = (eventId: number, signal: AbortSignal) =>
  session.request<Forecast | null>(`/events/${eventId}/forecast`, { signal });

export const getForecastQuotes = (eventId: number, signal: AbortSignal) =>
  apiRequest<ForecastQuotes>(
    `/events/${eventId}/forecast-quotes`,
    { signal },
  );

export const saveForecast = (eventId: number, outcomeId: number) =>
  session.request<Forecast & ForecastQuotes>(`/events/${eventId}/forecast`, {
    method: 'PUT',
    json: { outcomeId },
  });
