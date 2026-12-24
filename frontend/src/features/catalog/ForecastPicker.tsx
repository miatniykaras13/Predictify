import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../shared/api/apiRequest';
import { Button } from '../../shared/ui';
import { useSessionStatus } from '../auth/useSessionStatus';
import type { EventDetails } from './api';
import {
  getForecast,
  getForecastQuotes,
  saveForecast,
  type Forecast,
} from './forecastApi';
import { formatDateTime, timeZoneLabel } from './format';

const coefficientFormat = new Intl.NumberFormat('ru', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'Приём прогнозов завершён.';
    if (error.status === 401) return 'Войдите снова, чтобы сохранить прогноз.';
  }
  return 'Не удалось выполнить запрос. Повторите попытку.';
}

export function ForecastPicker({ event }: { event: EventDetails }) {
  const sessionStatus = useSessionStatus();
  return (
    <section>
      <h2>Исходы</h2>
      {event.outcomes.length === 0 ? (
        <p>Исходы ещё не заданы.</p>
      ) : sessionStatus === 'signed-in' ? (
        <SignedInForecastPicker event={event} />
      ) : (
        <>
          <ul className="outcome-list">
            {event.outcomes.map((outcome) => (
              <li key={outcome.id}>{outcome.name}</li>
            ))}
          </ul>
          {sessionStatus === 'guest' &&
            event.status === 'open' &&
            event.closesAt &&
            Date.parse(event.closesAt) > Date.now() && (
              <Link to="/login">Войти, чтобы сделать прогноз</Link>
            )}
        </>
      )}
    </section>
  );
}

function SignedInForecastPicker({ event }: { event: EventDetails }) {
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [selection, setSelection] =
    useState<EventDetails['outcomes'][number]>();
  const [quotes, setQuotes] =
    useState<Awaited<ReturnType<typeof getForecastQuotes>>>();
  const [loading, setLoading] = useState(true);
  const [loadingError, setLoadingError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getForecast(event.id, controller.signal).then(
      (response) => {
        if (!controller.signal.aborted) {
          setForecast(response);
          setLoading(false);
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) {
          setLoadingError(errorMessage(cause));
          setLoading(false);
        }
      },
    );
    return () => controller.abort();
  }, [event.id]);

  useEffect(() => {
    if (!selection || closed) return;
    const controller = new AbortController();
    getForecastQuotes(event.id, controller.signal).then(
      setQuotes,
      (cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      },
    );
    return () => controller.abort();
  }, [event.id, selection, closed]);

  const deadline = quotes?.closesAt ?? event.closesAt;
  const canVote =
    !closed &&
    event.status === 'open' &&
    !!deadline &&
    Date.parse(deadline) > Date.now();
  const quote = quotes?.outcomes.find(
    (entry) => entry.outcomeId === selection?.id,
  );

  async function confirm(outcomeId: number) {
    setSaving(true);
    setError('');
    try {
      setForecast(await saveForecast(event.id, outcomeId));
      setSelection(undefined);
      setQuotes(undefined);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) setClosed(true);
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {loadingError && <p role="alert">{loadingError}</p>}
      {forecast && (
        <p role="status">
          Ваш прогноз — {forecast.outcome.name}. Изменён{' '}
          {formatDateTime(forecast.updatedAt)} ({timeZoneLabel()}).
        </p>
      )}
      <ul className="outcome-list">
        {event.outcomes.map((outcome) => (
          <li className="outcome-card" key={outcome.id}>
            <h3>{outcome.name}</h3>
            {canVote && (
              <Button
                variant="secondary"
                disabled={saving || loading}
                onClick={() => {
                  if (selection?.id === outcome.id && !error) return;
                  setError('');
                  setQuotes(undefined);
                  setSelection({ ...outcome });
                }}
              >
                Выбрать прогноз
              </Button>
            )}
          </li>
        ))}
      </ul>
      {selection && canVote && (
        <div>
          <p>Выбранный исход — {selection.name}</p>
          <p>
            Приём до {formatDateTime(deadline)} ({timeZoneLabel()})
          </p>
          {quote ? (
            <>
              <p>
                Текущий коэффициент —{' '}
                {coefficientFormat.format(quote.coefficient)}
              </p>
              <p>Предварительная награда — {quote.preliminaryReward} очков</p>
              <Button
                disabled={saving || loading}
                onClick={() => void confirm(selection.id)}
              >
                {saving ? 'Сохраняем…' : 'Подтвердить прогноз'}
              </Button>
            </>
          ) : (
            !error && <p role="status">Загружаем коэффициент…</p>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
