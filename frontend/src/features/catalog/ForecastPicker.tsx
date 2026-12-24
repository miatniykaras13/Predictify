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
  type ForecastQuotes,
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
  const [quotes, setQuotes] = useState<ForecastQuotes>();
  const [quoteError, setQuoteError] = useState('');
  useEffect(() => {
    if (event.status !== 'open') return;
    const controller = new AbortController();
    getForecastQuotes(event.id, controller.signal).then(
      (response) => {
        if (!controller.signal.aborted) setQuotes(response);
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setQuoteError(errorMessage(cause));
      },
    );
    return () => controller.abort();
  }, [event.id, event.status]);
  const currentQuotes = event.status === 'open' ? quotes : undefined;
  return (
    <section>
      <h2>Исходы</h2>
      {event.outcomes.length === 0 ? (
        <p>Исходы ещё не заданы.</p>
      ) : sessionStatus === 'signed-in' ? (
        <SignedInForecastPicker
          event={event}
          quotes={currentQuotes}
          onSaved={setQuotes}
        />
      ) : (
        <>
          <ul className="outcome-list">
            {event.outcomes.map((outcome) => (
              <li className="outcome-card" key={outcome.id}>
                <h3>{outcome.name}</h3>
                <OutcomeDetails
                  event={event}
                  outcomeId={outcome.id}
                  quotes={currentQuotes}
                />
              </li>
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
      {quoteError && <p role="alert">{quoteError}</p>}
      {currentQuotes && (
        <p>
          Коэффициенты и предварительная награда могут измениться до закрытия
          приёма прогнозов.
        </p>
      )}
    </section>
  );
}

function OutcomeDetails({
  event,
  outcomeId,
  quotes,
}: {
  event: EventDetails;
  outcomeId: number;
  quotes?: ForecastQuotes;
}) {
  const finalQuote = event.closureSnapshot?.outcomes.find(
    (entry) => entry.outcomeId === outcomeId,
  );
  if (finalQuote)
    return (
      <p>
        Голосов — {finalQuote.forecastCount}. Итоговый коэффициент —{' '}
        {coefficientFormat.format(finalQuote.coefficient)}.
      </p>
    );
  const quote = quotes?.outcomes.find((entry) => entry.outcomeId === outcomeId);
  if (!quote) return null;
  return (
    <p>
      Голосов — {quote.votes}. Коэффициент —{' '}
      {coefficientFormat.format(quote.coefficient)}. Предварительная награда —{' '}
      {quote.preliminaryReward} очков.
    </p>
  );
}

function SignedInForecastPicker({
  event,
  quotes,
  onSaved,
}: {
  event: EventDetails;
  quotes?: ForecastQuotes;
  onSaved: (quotes: ForecastQuotes) => void;
}) {
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [selection, setSelection] =
    useState<EventDetails['outcomes'][number]>();
  const [confirmationQuotes, setConfirmationQuotes] =
    useState<ForecastQuotes>();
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
      (response) => {
        if (!controller.signal.aborted) {
          setConfirmationQuotes(response);
          onSaved(response);
        }
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 409) setClosed(true);
        setError(errorMessage(cause));
      },
    );
    return () => controller.abort();
  }, [event.id, selection, closed, onSaved]);

  const deadline = quotes?.closesAt ?? event.closesAt;
  const canVote =
    !closed &&
    event.status === 'open' &&
    !!deadline &&
    Date.parse(deadline) > Date.now();
  const quote = confirmationQuotes?.outcomes.find(
    (entry) => entry.outcomeId === selection?.id,
  );

  async function confirm(outcomeId: number) {
    setSaving(true);
    setError('');
    try {
      const saved = await saveForecast(event.id, outcomeId);
      setForecast(saved);
      onSaved(saved);
      setSelection(undefined);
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
            <OutcomeDetails
              event={event}
              outcomeId={outcome.id}
              quotes={quotes}
            />
            {canVote && (
              <Button
                variant="secondary"
                disabled={saving || loading || !quotes}
                onClick={() => {
                  setError('');
                  setConfirmationQuotes(undefined);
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
