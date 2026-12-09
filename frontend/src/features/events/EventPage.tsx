import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, ErrorState, LoadingState } from '../../shared/ui';
import { getEvent, type EventDetails } from './api';
import {
  describeEventError,
  eventStatusLabels,
  formatEventDate,
  safeHttpUrl,
} from './format';

function formatOdds(odds: number | null): string {
  return odds === null
    ? 'коэффициент пока не рассчитан'
    : `×${odds.toFixed(2)}`;
}

export function EventPage() {
  const { eventId = '' } = useParams();
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError('');

    getEvent(eventId)
      .then((response) => {
        if (cancelled) return;
        setEvent(response);
        setStatus('ready');
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(describeEventError(cause));
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [eventId, reloadKey]);

  if (status === 'loading') {
    return (
      <>
        <h1>Событие</h1>
        <LoadingState description="Загружаем карточку события." />
      </>
    );
  }

  if (status === 'error' || !event) {
    return (
      <>
        <h1>Событие</h1>
        <ErrorState
          description={error}
          onRetry={() => setReloadKey((current) => current + 1)}
        />
        <Link to="/events">Вернуться к каталогу</Link>
      </>
    );
  }

  const resultOutcome = event.result
    ? event.outcomes.find((outcome) => outcome.id === event.result?.outcomeId)
    : undefined;
  const resultSource = event.result ? safeHttpUrl(event.result.source) : null;
  const criteriaSource = safeHttpUrl(event.resolutionSource);

  return (
    <>
      <p>
        <Link to="/events">← Все события</Link>
      </p>

      <article className="event-details">
        <header className="event-details__header">
          <p className="event-card__meta">
            <span className="event-card__category">{event.category.name}</span>
            <span className={`status-badge status-badge--${event.status}`}>
              {eventStatusLabels[event.status]}
            </span>
          </p>
          <h1>{event.question}</h1>
          <p className="event-details__acceptance">
            {event.acceptingPredictions
              ? 'Приём прогнозов открыт до указанного срока.'
              : 'Приём прогнозов закрыт.'}
          </p>
        </header>

        {event.imageUrl ? (
          <img className="event-details__image" src={event.imageUrl} alt="" />
        ) : (
          <div className="event-details__placeholder" aria-hidden="true">
            Изображение не добавлено
          </div>
        )}

        {event.clarification && (
          <section
            className="event-clarification"
            aria-labelledby="event-clarification-title"
          >
            <h2 id="event-clarification-title">Уточнение условий</h2>
            <p>{event.clarification}</p>
          </section>
        )}

        <section aria-labelledby="event-dates-title">
          <h2 id="event-dates-title">Сроки</h2>
          <dl className="event-details__dates">
            <div>
              <dt>Прогнозы принимаются до</dt>
              <dd>{formatEventDate(event.predictionsCloseAt)}</dd>
            </div>
            <div>
              <dt>Ожидаемый результат</dt>
              <dd>{formatEventDate(event.expectedResultAt)}</dd>
            </div>
            {event.closedAt && (
              <div>
                <dt>Приём закрыт</dt>
                <dd>{formatEventDate(event.closedAt)}</dd>
              </div>
            )}
          </dl>
        </section>

        <section aria-labelledby="event-outcomes-title">
          <h2 id="event-outcomes-title">Исходы</h2>
          {event.outcomes.length === 0 ? (
            <p>Исходы ещё не заданы.</p>
          ) : (
            <ul className="outcome-list">
              {event.outcomes.map((outcome) => (
                <li className="outcome-card" key={outcome.id}>
                  <div>
                    <h3>{outcome.label}</h3>
                    <p className="outcome-card__odds">
                      {formatOdds(outcome.odds)}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    disabled
                    title="Выбор прогноза появится после подключения модуля прогнозов."
                  >
                    Выбрать прогноз
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="event-details__note">
            Сохранение прогноза станет доступно после подключения модуля
            прогнозов; для этого место уже подготовлено.
          </p>
        </section>

        {event.result && (
          <section
            className="event-result"
            aria-labelledby="event-result-title"
          >
            <h2 id="event-result-title">Подтверждённый результат</h2>
            <p>
              <strong>{resultOutcome?.label ?? 'Исход'}</strong>
            </p>
            <p>{event.result.reason}</p>
            <p>
              Источник:{' '}
              {resultSource ? (
                <a href={resultSource} target="_blank" rel="noreferrer">
                  {event.result.source}
                </a>
              ) : (
                event.result.source
              )}
            </p>
            <p className="event-details__note">
              Подтверждено {formatEventDate(event.result.confirmedAt)}
            </p>
          </section>
        )}

        <section aria-labelledby="event-rules-title">
          <h2 id="event-rules-title">Условия определения результата</h2>
          <p>{event.resolutionCriteria}</p>
          <p>
            Источник проверки:{' '}
            {criteriaSource ? (
              <a href={criteriaSource} target="_blank" rel="noreferrer">
                {event.resolutionSource}
              </a>
            ) : (
              event.resolutionSource
            )}
          </p>
        </section>
      </article>
    </>
  );
}
