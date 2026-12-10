import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useSessionStatus } from '../auth/useSessionStatus';
import {
  amendEvent,
  removeEventImage,
  setEventImage,
} from '../moderation/amendments/api';
import { describeAmendmentError } from '../moderation/amendments/format';
import { getHistory, type HistoryEntry } from '../moderation/drafts/api';
import {
  Button,
  ErrorState,
  LoadingState,
  TextField,
  Textarea,
} from '../../shared/ui';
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

function toDateTimeInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  ].join('T');
}

function fromDateTimeInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function historyLabel(action: string): string {
  const labels: Record<string, string> = {
    'event.published': 'Публикация',
    'event.question_corrected': 'Исправлен вопрос',
    'event.clarification_updated': 'Изменено уточнение',
    'event.expected_result_rescheduled': 'Перенесена ожидаемая дата',
    'event.image_updated': 'Изменено изображение',
    'event.image_removed': 'Удалено изображение',
  };
  return labels[action] ?? action;
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function HistoryList({ items }: { items: HistoryEntry[] }) {
  if (items.length === 0) {
    return <p className="event-details__note">Записей пока нет.</p>;
  }
  return (
    <ul className="history-list">
      {items.map((item, index) => (
        <li className="history-item" key={`${item.occurredAt}-${index}`}>
          <p className="history-item__title">{historyLabel(item.action)}</p>
          <p className="history-item__meta">
            {formatEventDate(item.occurredAt)}
            {item.reason ? ` · ${item.reason}` : ''}
          </p>
          <details>
            <summary>До и после</summary>
            <div className="history-item__values">
              <div>
                <p className="history-item__label">До</p>
                <pre>{renderValue(item.beforeValues)}</pre>
              </div>
              <div>
                <p className="history-item__label">После</p>
                <pre>{renderValue(item.afterValues)}</pre>
              </div>
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}

type AmendmentKind =
  'question' | 'clarification' | 'expectedResultAt' | 'image';

export function EventPage() {
  const { eventId = '' } = useParams();
  const sessionStatus = useSessionStatus();
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [amendmentKind, setAmendmentKind] =
    useState<AmendmentKind>('clarification');
  const [question, setQuestion] = useState('');
  const [clarification, setClarification] = useState('');
  const [clearClarification, setClearClarification] = useState(false);
  const [expectedResultAt, setExpectedResultAt] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError('');

    getEvent(eventId)
      .then((response) => {
        if (cancelled) return;
        setEvent(response);
        setQuestion(response.question);
        setClarification(response.clarification ?? '');
        setExpectedResultAt(toDateTimeInput(response.expectedResultAt));
        setImageUrl(response.imageUrl ?? '');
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

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const response = await getHistory(eventId);
      setHistory(response.items);
    } catch (cause) {
      setHistoryError(describeAmendmentError(cause));
    } finally {
      setHistoryLoading(false);
    }
  }, [eventId]);

  async function submitAmendment(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (!event) return;
    setPending(true);
    setFormError('');
    setFormSuccess('');
    try {
      let next = event;
      if (amendmentKind === 'question') {
        next = await amendEvent(eventId, {
          question: question.trim(),
          reason: reason.trim(),
        });
        setFormSuccess('Вопрос обновлён.');
      } else if (amendmentKind === 'clarification') {
        next = await amendEvent(eventId, {
          clarification: clearClarification ? null : clarification.trim(),
          reason: reason.trim(),
        });
        setFormSuccess('Уточнение сохранено.');
      } else if (amendmentKind === 'expectedResultAt') {
        const iso = fromDateTimeInput(expectedResultAt);
        if (!iso) {
          setFormError('Укажите корректную дату и время.');
          return;
        }
        next = await amendEvent(eventId, {
          expectedResultAt: iso,
          reason: reason.trim(),
        });
        setFormSuccess('Ожидаемая дата обновлена.');
      } else {
        const result = await setEventImage(
          eventId,
          imageUrl.trim(),
          reason.trim(),
        );
        next = { ...event, imageUrl: result.imageUrl };
        setFormSuccess('Изображение обновлено.');
      }
      setEvent(next);
      setQuestion(next.question);
      setClarification(next.clarification ?? '');
      setExpectedResultAt(toDateTimeInput(next.expectedResultAt));
      setImageUrl(next.imageUrl ?? '');
      setReason('');
      if (history !== null) {
        await loadHistory();
      }
    } catch (cause) {
      setFormError(describeAmendmentError(cause));
    } finally {
      setPending(false);
    }
  }

  async function submitRemoveImage() {
    if (!event) return;
    setPending(true);
    setFormError('');
    setFormSuccess('');
    try {
      await removeEventImage(eventId, reason.trim());
      const next = { ...event, imageUrl: null };
      setEvent(next);
      setImageUrl('');
      setReason('');
      setFormSuccess('Изображение удалено.');
      if (history !== null) {
        await loadHistory();
      }
    } catch (cause) {
      setFormError(describeAmendmentError(cause));
    } finally {
      setPending(false);
    }
  }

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

        {sessionStatus === 'signed-in' && (
          <section
            className="amendment-panel"
            aria-labelledby="amendment-title"
          >
            <h2 id="amendment-title">Уточнить опубликованное событие</h2>
            <p className="event-details__note">
              После публикации нельзя менять категорию, исходы, срок приёма
              прогнозов, критерии и источник проверки. Для каждого уточнения
              нужна причина.
            </p>

            <form className="auth-form" onSubmit={submitAmendment}>
              <div className="field">
                <label htmlFor="amendment-kind">Что уточнить</label>
                <select
                  id="amendment-kind"
                  value={amendmentKind}
                  onChange={(formEvent) =>
                    setAmendmentKind(formEvent.target.value as AmendmentKind)
                  }
                >
                  <option value="question">Исправить вопрос</option>
                  <option value="clarification">Уточнение условий</option>
                  <option value="expectedResultAt">
                    Перенести ожидаемую дату
                  </option>
                  <option value="image">Изображение</option>
                </select>
              </div>

              {amendmentKind === 'question' && (
                <TextField
                  label="Вопрос"
                  value={question}
                  onChange={(formEvent) => setQuestion(formEvent.target.value)}
                  maxLength={500}
                  required
                />
              )}

              {amendmentKind === 'clarification' && (
                <>
                  <Textarea
                    label="Уточнение"
                    value={clarification}
                    onChange={(formEvent) =>
                      setClarification(formEvent.target.value)
                    }
                    maxLength={2000}
                    rows={3}
                    disabled={clearClarification}
                  />
                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      checked={clearClarification}
                      onChange={(formEvent) =>
                        setClearClarification(formEvent.target.checked)
                      }
                    />
                    Удалить уточнение
                  </label>
                </>
              )}

              {amendmentKind === 'expectedResultAt' && (
                <TextField
                  label="Новая ожидаемая дата результата"
                  type="datetime-local"
                  value={expectedResultAt}
                  onChange={(formEvent) =>
                    setExpectedResultAt(formEvent.target.value)
                  }
                  required
                />
              )}

              {amendmentKind === 'image' && (
                <TextField
                  label="Ссылка на изображение"
                  type="url"
                  value={imageUrl}
                  onChange={(formEvent) => setImageUrl(formEvent.target.value)}
                  maxLength={2048}
                  placeholder="https://…"
                  required
                />
              )}

              <TextField
                label="Причина"
                value={reason}
                onChange={(formEvent) => setReason(formEvent.target.value)}
                maxLength={1000}
                required
              />

              {formError && (
                <p className="field__error" role="alert">
                  {formError}
                </p>
              )}
              {formSuccess && (
                <p className="form-success" role="status">
                  {formSuccess}
                </p>
              )}

              <div className="draft-form__actions">
                <Button type="submit" disabled={pending}>
                  {pending ? 'Сохраняем…' : 'Сохранить уточнение'}
                </Button>
                {amendmentKind === 'image' && event.imageUrl && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending || !reason.trim()}
                    onClick={() => void submitRemoveImage()}
                  >
                    Удалить изображение
                  </Button>
                )}
              </div>
            </form>

            <div className="history-block">
              <div className="history-block__header">
                <h3>История изменений</h3>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={historyLoading}
                  onClick={() => void loadHistory()}
                >
                  {historyLoading ? 'Загружаем…' : 'Показать историю'}
                </Button>
              </div>
              {historyError && (
                <p className="field__error" role="alert">
                  {historyError}
                </p>
              )}
              {history && <HistoryList items={history} />}
            </div>
          </section>
        )}
      </article>
    </>
  );
}
