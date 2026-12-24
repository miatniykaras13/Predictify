import { useEffect, useState, type FormEvent } from 'react';
import { Link, useOutletContext, useParams } from 'react-router';
import type { AppOutletContext } from '../../app/AppLayout';
import { ApiError } from '../../shared/api/apiRequest';
import { Button, ErrorState, LoadingState, Textarea } from '../../shared/ui';
import { describeManageError } from '../manage/api';
import { EventHistory } from '../manage/EventHistory';
import {
  closeEvent,
  describeCatalogError,
  getEvent,
  type EventDetails,
} from './api';
import { ForecastPicker } from './ForecastPicker';
import { EventResult } from './EventResult';
import { formatDateTime, statusLabels, timeZoneLabel } from './format';

export function EventPage() {
  const { eventId = '' } = useParams();
  return <EventPageContent key={eventId} eventId={eventId} />;
}

function EventPageContent({ eventId }: { eventId: string }) {
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [closeNotice, setCloseNotice] = useState('');
  const { profile } = useOutletContext<AppOutletContext>();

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

  const calculating = event?.status === 'calculating';
  useEffect(() => {
    if (!calculating) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const updated = await getEvent(eventId, signal);
        if (signal.aborted) return;
        setEvent(updated);
        if (updated.status !== 'calculating') return;
      } catch {
        if (signal.aborted) return;
      }
      timer = setTimeout(() => void poll(), 3000);
    }
    timer = setTimeout(() => void poll(), 3000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [calculating, eventId]);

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

  const isAdmin = profile?.role === 'admin';
  const canManage =
    isAdmin ||
    (profile?.role === 'moderator' &&
      profile.categoryIds.includes(event.category.id));
  const canClose =
    event.status === 'open' &&
    event.closesAt &&
    Date.parse(event.closesAt) > Date.now() &&
    canManage;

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

        {closeNotice && <p role="status">{closeNotice}</p>}
        {canClose && (
          <EventCloseForm
            eventId={event.id}
            onUpdate={(message) => {
              setCloseNotice(message);
              setReloadKey((key) => key + 1);
            }}
          />
        )}
        <EventResult
          key={`${event.status}:${event.result?.revision ?? 0}`}
          event={event}
          canManage={canManage}
          isAdmin={isAdmin}
          onSaved={(updated) => {
            setCloseNotice('');
            setEvent(updated);
          }}
          onConflict={(message) => {
            setCloseNotice(message);
            setReloadKey((key) => key + 1);
          }}
        />
        <ForecastPicker key={event.id} event={event} />

        <section>
          <h2>Условия определения результата</h2>
          <p>{event.criteria ?? '—'}</p>
          <p>Источник проверки: {event.verificationSource ?? '—'}</p>
        </section>
        {canManage && (
          <EventHistory eventId={event.id} updatedAt={event.updatedAt} />
        )}
      </article>
    </>
  );
}

function EventCloseForm({
  eventId,
  onUpdate,
}: {
  eventId: number;
  onUpdate: (message: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [closing, setClosing] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setClosing(true);
    try {
      await closeEvent(eventId, reason);
      onUpdate('Приём прогнозов закрыт.');
    } catch (cause) {
      const message = describeManageError(cause);
      if (cause instanceof ApiError && cause.status === 409) onUpdate(message);
      else setError(message);
    } finally {
      setClosing(false);
    }
  }

  return (
    <section className="event-close-panel">
      <h2>Закрыть приём прогнозов</h2>
      <p>Закрытие необратимо.</p>
      <form onSubmit={submit}>
        <Textarea
          label="Причина закрытия"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          maxLength={1000}
          rows={3}
        />
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={closing || !reason.trim()}>
          {closing ? 'Закрываем…' : 'Закрыть приём'}
        </Button>
      </form>
    </section>
  );
}
