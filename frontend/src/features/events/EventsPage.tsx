import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  TextField,
} from '../../shared/ui';
import {
  eventStatuses,
  listEvents,
  listPublicCategories,
  type EventStatus,
  type EventSummary,
  type PublicCategory,
} from './api';
import { eventStatusLabels, formatEventDate } from './format';

const pageSize = 20;

type Filter = {
  query: string;
  categoryId: string;
  status: EventStatus | '';
};

const emptyFilter: Filter = { query: '', categoryId: '', status: '' };

export function EventsPage() {
  const [items, setItems] = useState<EventSummary[]>([]);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [filter, setFilter] = useState<Filter>(emptyFilter);
  const [draft, setDraft] = useState<Filter>(emptyFilter);

  useEffect(() => {
    let cancelled = false;
    listPublicCategories()
      .then((response) => {
        if (!cancelled) setCategories(response.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setLoadError('');

    listEvents({
      query: filter.query,
      categoryId: filter.categoryId,
      status: filter.status,
      limit: pageSize + 1,
      offset: page * pageSize,
    })
      .then((response) => {
        if (cancelled) return;
        setItems(response.items.slice(0, pageSize));
        setHasNext(response.items.length > pageSize);
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError('Не удалось загрузить события. Повторите попытку.');
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [filter, page, reloadKey]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(0);
    setFilter({
      query: draft.query.trim(),
      categoryId: draft.categoryId,
      status: draft.status,
    });
  }

  function reset() {
    setDraft(emptyFilter);
    setFilter(emptyFilter);
    setPage(0);
  }

  const hasFilters = Boolean(
    filter.query || filter.categoryId || filter.status,
  );

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>События</h1>
          <p>
            Публичные вопросы, условия и сроки. Выберите событие, чтобы изучить
            исходы и прогнозы.
          </p>
        </div>
      </div>

      <section className="admin-panel" aria-labelledby="event-filters-title">
        <h2 id="event-filters-title">Поиск и фильтры</h2>
        <form className="catalog-filters" onSubmit={submit}>
          <TextField
            label="Поиск по вопросу"
            value={draft.query}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                query: event.target.value,
              }))
            }
            maxLength={200}
            placeholder="Например, матч"
          />
          <div className="field">
            <label htmlFor="event-filter-category">Категория</label>
            <select
              id="event-filter-category"
              value={draft.categoryId}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  categoryId: event.target.value,
                }))
              }
            >
              <option value="">Все категории</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="event-filter-status">Состояние</label>
            <select
              id="event-filter-status"
              value={draft.status}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  status: event.target.value as EventStatus | '',
                }))
              }
            >
              <option value="">Любое состояние</option>
              {eventStatuses.map((value) => (
                <option key={value} value={value}>
                  {eventStatusLabels[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="catalog-filters__actions">
            <Button type="submit">Найти</Button>
            <Button
              type="button"
              variant="secondary"
              onClick={reset}
              disabled={
                !hasFilters &&
                !draft.query &&
                !draft.categoryId &&
                !draft.status
              }
            >
              Сбросить
            </Button>
          </div>
        </form>
      </section>

      {status === 'loading' && (
        <LoadingState description="Загружаем каталог событий." />
      )}

      {status === 'error' && (
        <ErrorState
          description={loadError}
          onRetry={() => setReloadKey((current) => current + 1)}
        />
      )}

      {status === 'ready' && items.length === 0 && (
        <EmptyState
          title={hasFilters ? 'Ничего не найдено' : 'Пока нет событий'}
          description={
            hasFilters
              ? 'Измените поисковый запрос или сбросьте фильтры.'
              : 'Здесь появятся опубликованные события.'
          }
        />
      )}

      {status === 'ready' && items.length > 0 && (
        <>
          <ul className="event-grid">
            {items.map((event) => (
              <li key={event.id}>
                <article className="event-card">
                  {event.imageUrl ? (
                    <img
                      className="event-card__image"
                      src={event.imageUrl}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <div className="event-card__placeholder" aria-hidden="true">
                      Изображение не добавлено
                    </div>
                  )}
                  <div className="event-card__body">
                    <p className="event-card__meta">
                      <span className="event-card__category">
                        {event.category.name}
                      </span>
                      <span
                        className={`status-badge status-badge--${event.status}`}
                      >
                        {eventStatusLabels[event.status]}
                      </span>
                    </p>
                    <h2>
                      <Link to={`/events/${event.id}`}>{event.question}</Link>
                    </h2>
                    <dl className="event-card__dates">
                      <div>
                        <dt>Прогнозы до</dt>
                        <dd>{formatEventDate(event.predictionsCloseAt)}</dd>
                      </div>
                      <div>
                        <dt>Ожидаемый результат</dt>
                        <dd>{formatEventDate(event.expectedResultAt)}</dd>
                      </div>
                    </dl>
                    <p className="event-card__acceptance">
                      {event.acceptingPredictions
                        ? 'Приём прогнозов открыт'
                        : 'Приём прогнозов закрыт'}
                    </p>
                  </div>
                </article>
              </li>
            ))}
          </ul>

          <nav className="pagination" aria-label="Страницы каталога">
            <Button
              variant="secondary"
              onClick={() => setPage((current) => Math.max(0, current - 1))}
              disabled={page === 0}
            >
              Назад
            </Button>
            <span>Страница {page + 1}</span>
            <Button
              variant="secondary"
              onClick={() => setPage((current) => current + 1)}
              disabled={!hasNext}
            >
              Вперёд
            </Button>
          </nav>
        </>
      )}
    </>
  );
}
