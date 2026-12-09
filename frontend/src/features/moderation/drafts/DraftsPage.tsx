import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
} from '../../../shared/ui';
import { listPublicCategories, type PublicCategory } from '../../events/api';
import { formatEventDate } from '../../events/format';
import { createDraft, deleteDraft, listDrafts, type Draft } from './api';
import { describeDraftError } from './format';

export function DraftsPage() {
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [loadError, setLoadError] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleting, setDeleting] = useState<Draft | null>(null);

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError('');
    try {
      const response = await listDrafts();
      setDrafts(response.items);
      setStatus('ready');
    } catch (error) {
      setLoadError(describeDraftError(error));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
    listPublicCategories()
      .then((response) =>
        setCategories(response.items.filter((category) => !category.archived)),
      )
      .catch(() => undefined);
  }, [load]);

  function categoryName(id: string): string {
    return categories.find((category) => category.id === id)?.name ?? id;
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!categoryId) {
      setFormError('Выберите активную категорию.');
      return;
    }
    setPending(true);
    setFormError('');
    try {
      const draft = await createDraft({ categoryId });
      navigate(`/moderation/drafts/${draft.id}`);
    } catch (error) {
      setFormError(describeDraftError(error));
    } finally {
      setPending(false);
    }
  }

  async function submitDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deleting) return;
    setPending(true);
    setFormError('');
    try {
      await deleteDraft(deleting.id);
      setDeleting(null);
      await load();
    } catch (error) {
      setFormError(describeDraftError(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Черновики</h1>
          <p>
            Создавайте события постепенно, проверьте условия и публикуйте без
            отдельного одобрения.
          </p>
        </div>
      </div>

      <section className="admin-panel" aria-labelledby="create-draft-title">
        <h2 id="create-draft-title">Новый черновик</h2>
        <form className="auth-form" onSubmit={submitCreate}>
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
          {formError && !deleting && (
            <p className="field__error" role="alert">
              {formError}
            </p>
          )}
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? 'Создаём…' : 'Создать черновик'}
            </Button>
          </div>
        </form>
      </section>

      {status === 'loading' && (
        <LoadingState description="Загружаем ваши черновики." />
      )}

      {status === 'error' && (
        <ErrorState description={loadError} onRetry={() => void load()} />
      )}

      {status === 'ready' && drafts.length === 0 && (
        <EmptyState
          title="Черновиков пока нет"
          description="Создайте первый черновик, чтобы подготовить событие к публикации."
        />
      )}

      {status === 'ready' && drafts.length > 0 && (
        <ul className="draft-list">
          {drafts.map((draft) => (
            <li className="draft-card" key={draft.id}>
              <div>
                <h2>{draft.question ?? 'Без вопроса'}</h2>
                <p className="draft-card__meta">
                  {categoryName(draft.categoryId)} · исходов:{' '}
                  {draft.outcomes.length}
                </p>
                <p className="draft-card__meta">
                  Обновлён {formatEventDate(draft.updatedAt)}
                </p>
              </div>
              <div className="draft-card__actions">
                <Link to={`/moderation/drafts/${draft.id}`}>
                  <Button variant="secondary">Редактировать</Button>
                </Link>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setFormError('');
                    setDeleting(draft);
                  }}
                  disabled={pending}
                >
                  Удалить
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={deleting !== null}
        title="Удалить черновик"
        onClose={() => {
          setDeleting(null);
          setFormError('');
        }}
      >
        {deleting && (
          <form className="auth-form" onSubmit={submitDelete}>
            <p>
              Удалить черновик «{deleting.question ?? 'Без вопроса'}»? Это
              действие необратимо.
            </p>
            {formError && (
              <p className="field__error" role="alert">
                {formError}
              </p>
            )}
            <div>
              <Button type="submit" disabled={pending}>
                {pending ? 'Удаляем…' : 'Удалить'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
