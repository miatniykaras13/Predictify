import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { getCategories, type Category } from '../categories/api';
import { formatDateTime, statusLabels } from '../catalog/format';
import type { EventList, EventSummary } from '../catalog/api';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  TextField,
} from '../../shared/ui';
import {
  createDraft,
  deleteDraft,
  describeManageError,
  getManagedEvents,
  managedStatuses,
} from './api';

export function ManageEventsPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [data, setData] = useState<EventList | null>(null);
  const [kind, setKind] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [categories, setCategories] = useState<Category[]>([]);
  const [creating, setCreating] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [question, setQuestion] = useState('');
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void getCategories(controller.signal)
      .then((list) =>
        setCategories(list.filter((category) => category.archivedAt === null)),
      )
      .catch(() => setCategories([]));
    return () => controller.abort();
  }, []);

  const load = useCallback(async () => {
    setKind('loading');
    setError('');
    try {
      setData(
        await getManagedEvents({ status: status || undefined, limit: 100 }),
      );
      setKind('ready');
    } catch (cause) {
      setError(describeManageError(cause));
      setKind('error');
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setFormError('');
    try {
      const created = await createDraft({
        categoryId: Number(categoryId),
        ...(question.trim() ? { question: question.trim() } : {}),
      });
      setCreating(false);
      setQuestion('');
      navigate(`/admin/events/${created.id}`);
    } catch (cause) {
      setFormError(describeManageError(cause));
    } finally {
      setPending(false);
    }
  }

  async function remove(event: EventSummary) {
    setPending(true);
    setError('');
    try {
      await deleteDraft(event.id);
      await load();
    } catch (cause) {
      setError(describeManageError(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="page-header">
        <h1>Панель событий</h1>
        <Button onClick={() => setCreating(true)}>Создать черновик</Button>
      </div>

      <div className="filters">
        <div className="field">
          <label htmlFor="manage-status">Статус</label>
          <select
            id="manage-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            {managedStatuses.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      {kind === 'loading' && <LoadingState description="Загружаем события." />}
      {kind === 'error' && (
        <ErrorState
          description={error}
          onRetry={() => setReloadKey((key) => key + 1)}
        />
      )}
      {kind === 'ready' && data?.items.length === 0 && (
        <EmptyState
          title="Событий нет"
          description="Создайте черновик в доступной категории."
        />
      )}
      {kind === 'ready' && data && data.items.length > 0 && (
        <ul className="category-list">
          {data.items.map((event) => (
            <li className="category-item" key={event.id}>
              <div>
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
                <h2>{event.question ?? 'Черновик без вопроса'}</h2>
                <p className="category-item__meta">
                  Обновлено: {formatDateTime(event.updatedAt)}
                </p>
              </div>
              <div className="category-item__actions">
                <Link to={`/admin/events/${event.id}`}>Открыть</Link>
                {event.status === 'draft' && (
                  <Button
                    variant="secondary"
                    disabled={pending}
                    onClick={() => void remove(event)}
                  >
                    Удалить
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={creating}
        title="Новый черновик"
        onClose={() => setCreating(false)}
      >
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          <div className="field">
            <label htmlFor="draft-category">Категория</label>
            <select
              id="draft-category"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              required
            >
              <option value="">Выберите категорию</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>
          <TextField
            label="Вопрос"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            maxLength={500}
          />
          {formError && (
            <p className="field__error" role="alert">
              {formError}
            </p>
          )}
          <Button type="submit" disabled={pending || !categoryId}>
            Создать черновик
          </Button>
        </form>
      </Modal>
    </>
  );
}
