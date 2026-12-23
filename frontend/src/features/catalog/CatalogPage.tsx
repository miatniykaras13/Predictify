import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { getCategories, type Category } from '../categories/api';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  TextField,
} from '../../shared/ui';
import { describeCatalogError, getEvents, type EventList } from './api';
import { formatDateTime, statusLabels } from './format';

const LIMIT = 20;

export function CatalogPage() {
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [applied, setApplied] = useState({
    search: '',
    categoryId: '',
    status: '',
  });
  const [categories, setCategories] = useState<Category[]>([]);
  const [data, setData] = useState<EventList | null>(null);
  const [statusKind, setStatusKind] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getCategories(signal)
      .then((items) => {
        if (!signal.aborted) setCategories(items);
      })
      .catch(() => {
        if (!signal.aborted) setCategories([]);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatusKind('loading');
    setError('');
    getEvents(
      {
        ...(applied.search ? { search: applied.search } : {}),
        ...(applied.categoryId
          ? { categoryId: Number(applied.categoryId) }
          : {}),
        ...(applied.status ? { status: applied.status } : {}),
        limit: LIMIT,
        offset,
      },
      signal,
    )
      .then((response) => {
        if (signal.aborted) return;
        setData(response);
        setStatusKind('ready');
      })
      .catch((cause) => {
        if (signal.aborted) return;
        setError(describeCatalogError(cause));
        setStatusKind('error');
      });
    return () => controller.abort();
  }, [applied, offset, reloadKey]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOffset(0);
    setApplied({ search: search.trim(), categoryId, status });
  }

  return (
    <>
      <h1>События</h1>

      <form className="filters" onSubmit={apply}>
        <TextField
          label="Поиск по вопросу"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          maxLength={200}
        />
        <div className="field">
          <label htmlFor="catalog-category">Категория</label>
          <select
            id="catalog-category"
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">Все категории</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.archivedAt ? ' (в архиве)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="catalog-status">Статус</label>
          <select
            id="catalog-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">Любой</option>
            {Object.entries(statusLabels)
              .filter(([key]) => key !== 'draft')
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        </div>
        <Button type="submit">Применить</Button>
      </form>

      {statusKind === 'loading' && (
        <LoadingState description="Загружаем события." />
      )}
      {statusKind === 'error' && (
        <ErrorState
          description={error}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      )}

      {statusKind === 'ready' && data?.items.length === 0 && (
        <EmptyState
          title="События не найдены"
          description="Измените фильтры или поиск."
        />
      )}

      {statusKind === 'ready' && data && data.items.length > 0 && (
        <>
          <p className="catalog-total">Найдено: {data.total}</p>
          <ul className="event-list">
            {data.items.map((event) => (
              <li className="event-card" key={event.id}>
                <Link to={`/events/${event.id}`} className="event-card__link">
                  {event.imageUrl ? (
                    <img
                      className="event-card__image"
                      src={event.imageUrl}
                      alt=""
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
                        {statusLabels[event.status]}
                      </span>
                    </p>
                    <h2 className="event-card__title">
                      {event.question ?? 'Вопрос не задан'}
                    </h2>
                    <p className="event-card__date">
                      Ожидаемый результат:{' '}
                      {formatDateTime(event.expectedResultAt)}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <div className="catalog-pager">
            <Button
              variant="secondary"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - LIMIT))}
            >
              Назад
            </Button>
            <Button
              variant="secondary"
              disabled={offset + LIMIT >= data.total}
              onClick={() => setOffset(offset + LIMIT)}
            >
              Далее
            </Button>
          </div>
        </>
      )}
    </>
  );
}
