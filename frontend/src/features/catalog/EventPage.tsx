import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Button, ErrorState, LoadingState, Textarea } from '../../shared/ui';
import {
  closeEvent,
  describeCatalogError,
  getEvent,
  type EventDetails,
} from './api';
import { session } from '../auth/session';
import { useSessionStatus } from '../auth/useSessionStatus';
import { formatDateTime, statusLabels, timeZoneLabel } from './format';

export function EventPage() {
  const { eventId = '' } = useParams();
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [reason, setReason] = useState('');
  const [closeError, setCloseError] = useState('');
  const [closing, setClosing] = useState(false);
  const [profile, setProfile] = useState<{
    role: string;
    categoryIds: number[];
  } | null>(null);
  const sessionStatus = useSessionStatus();
  const userId = session.getUserId();

  useEffect(() => {
    if (sessionStatus !== 'signed-in' || !userId) {
      setProfile(null);
      return;
    }
    const controller = new AbortController();
    session
      .request<{ role: string; categoryIds: number[] }>(`/users/${userId}`, {
        signal: controller.signal,
      })
      .then((user) => {
        if (!controller.signal.aborted) setProfile(user);
      })
      .catch(() => {
        if (!controller.signal.aborted) setProfile(null);
      });
    return () => controller.abort();
  }, [sessionStatus, userId]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatus('loading');
    setError('');
    getEvent(eventId, signal)
      .then((response) => {
        if (!signal.aborted) {
          setEvent(response);
          setStatus('ready');
        }
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) {
          setError(describeCatalogError(cause));
          setStatus('error');
        }
      });
    return () => {
      controller.abort();
    };
  }, [eventId, reloadKey]);

  if (status === 'loading')
    return <LoadingState description="Загружаем карточку события." />;

  if (status === 'error' || !event)
    return (
      <>
        <ErrorState
          description={error}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
        <Link to="/events">Вернуться к каталогу</Link>
      </>
    );

  const canClose = Boolean(
    profile &&
      event.status === 'open' &&
      (profile.role === 'admin' ||
        (profile.role === 'moderator' &&
          profile.categoryIds.includes(event.category.id))),
  );

  async function submitClose(eventTarget: FormEvent<HTMLFormElement>) {
    eventTarget.preventDefault();
    setCloseError('');
    setClosing(true);
    try {
      await closeEvent(eventId, reason);
      setReason('');
      setReloadKey((key) => key + 1);
    } catch {
      setCloseError(
        'Не удалось закрыть приём прогнозов. Проверьте права доступа и состояние события.',
      );
    } finally {
      setClosing(false);
    }
  }

  return (
    <>
      <p>
        <Link to="/events">← Все события</Link>
      </p>
      <article className="event-details">
        <p className="event-card__meta">
          <span className="event-card__category">{event.category.name}</span>
          <span className={`status-badge status-badge--${event.status}`}>
            {statusLabels[event.status]}
          </span>
        </p>
        <h1>{event.question ?? 'Вопрос не задан'}</h1>

        {event.imageUrl ? (
          <img className="event-details__image" src={event.imageUrl} alt="" />
        ) : (
          <div className="event-details__placeholder" aria-hidden="true">
            Изображение не добавлено
          </div>
        )}

        {event.description && <p>{event.description}</p>}
        {event.clarification && (
          <section className="event-clarification">
            <h2>Уточнение условий</h2>
            <p>{event.clarification}</p>
          </section>
        )}

        <section>
          <h2>Сроки</h2>
          <p className="event-details__note">Часовой пояс: {timeZoneLabel()}</p>
          <dl className="event-details__dates">
            <div>
              <dt>Прогнозы принимаются до</dt>
              <dd>{formatDateTime(event.closesAt)}</dd>
            </div>
            <div>
              <dt>Ожидаемый результат</dt>
              <dd>{formatDateTime(event.expectedResultAt)}</dd>
            </div>
            {event.closedAt && (
              <div>
                <dt>Приём закрыт</dt>
                <dd>{formatDateTime(event.closedAt)}</dd>
              </div>
            )}
          </dl>
        </section>

        {canClose && (
          <section className="event-close-panel">
            <h2>Закрыть приём прогнозов</h2>
            <p>
              После закрытия новые прогнозы приниматься не будут. Повторное
              открытие невозможно.
            </p>
            <form onSubmit={submitClose}>
              <Textarea
                label="Причина закрытия"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                required
                maxLength={1000}
                rows={3}
              />
              {closeError && <p role="alert">{closeError}</p>}
              <Button type="submit" disabled={closing || !reason.trim()}>
                {closing ? 'Закрываем…' : 'Закрыть приём'}
              </Button>
            </form>
          </section>
        )}

        {event.closureSnapshot && (
          <section>
            <h2>Зафиксированные коэффициенты</h2>
            <p className="event-details__note">
              Прогнозов на момент закрытия: {event.closureSnapshot.totalForecasts}
            </p>
            <ul className="outcome-list">
              {event.closureSnapshot.outcomes.map((outcome) => (
                <li className="outcome-card" key={outcome.outcomeId}>
                  <span>{outcome.name} · {outcome.forecastCount} прогнозов</span>
                  <strong>{(outcome.coefficientHundredths / 100).toFixed(2)}</strong>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2>Исходы</h2>
          {event.outcomes.length === 0 ? (
            <p>Исходы ещё не заданы.</p>
          ) : (
            <ul className="outcome-list">
              {event.outcomes.map((outcome) => (
                <li className="outcome-card" key={outcome.id}>
                  <h3>{outcome.name}</h3>
                  <Button variant="secondary" disabled>
                    Выбрать прогноз
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {!event.closureSnapshot && (
            <p className="event-details__note">
              Выбор прогноза и текущие коэффициенты появятся после подключения
              модуля прогнозов.
            </p>
          )}
        </section>

        <section>
          <h2>Условия определения результата</h2>
          <p>{event.criteria ?? '—'}</p>
          <p>Источник проверки: {event.verificationSource ?? '—'}</p>
        </section>
      </article>
    </>
  );
}
