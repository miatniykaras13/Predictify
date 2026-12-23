import { useEffect, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  TextField,
  Textarea,
} from '../../shared/ui';
import {
  countDrafts,
  createCategory,
  describeCategoryError,
  getCategories,
  removeCategory,
  updateCategory,
  type Category,
} from './api';

export function CategoriesPage() {
  const { isAdmin } = useOutletContext<{ isAdmin: boolean | null }>();
  if (isAdmin === null) return <LoadingState />;
  if (!isAdmin)
    return (
      <p role="alert">Для управления категориями нужны права администратора.</p>
    );
  return <CategoryManager />;
}

function CategoryManager() {
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [editing, setEditing] = useState<Category | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<Category | null>(null);

  const [archive, setArchive] = useState<{
    category: Category;
    total: number;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setStatus('loading');
    setError('');
    getCategories(signal)
      .then((items) => {
        if (signal.aborted) return;
        setCategories(items);
        setStatus('ready');
      })
      .catch((cause) => {
        if (signal.aborted) return;
        setError(describeCategoryError(cause));
        setStatus('error');
      });
    return () => controller.abort();
  }, [reloadKey]);

  function openCreate() {
    setName('');
    setDescription('');
    setFormError('');
    setEditing(null);
    setCreating(true);
  }

  function openEdit(category: Category) {
    setName(category.name);
    setDescription(category.description ?? '');
    setFormError('');
    setCreating(false);
    setEditing(category);
  }

  const formOpen = creating || editing !== null;

  async function submit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    setPending(true);
    setFormError('');
    try {
      const input = { name: name.trim(), description: description.trim() };
      if (editing) {
        const changes: Partial<typeof input> = {};
        if (input.name !== editing.name) changes.name = input.name;
        if (input.description !== (editing.description ?? ''))
          changes.description = input.description;
        if (Object.keys(changes).length)
          await updateCategory(editing.id, changes);
      } else await createCategory(input);
      setCreating(false);
      setEditing(null);
      setReloadKey((key) => key + 1);
    } catch (cause) {
      setFormError(describeCategoryError(cause));
    } finally {
      setPending(false);
    }
  }

  async function prepareArchive(category: Category) {
    setPending(true);
    setError('');
    try {
      const total = await countDrafts(category.id);
      setArchive({ category, total });
    } catch (cause) {
      setError(describeCategoryError(cause));
    } finally {
      setPending(false);
    }
  }

  async function toggleArchive(category: Category) {
    setArchive(null);
    setPending(true);
    setError('');
    try {
      await updateCategory(category.id, {
        archived: category.archivedAt === null,
      });
      setReloadKey((key) => key + 1);
    } catch (cause) {
      setError(describeCategoryError(cause));
    } finally {
      setPending(false);
    }
  }

  async function confirmRemoval() {
    if (!confirmDelete) return;
    setPending(true);
    setError('');
    try {
      await removeCategory(confirmDelete.id);
      setConfirmDelete(null);
      setReloadKey((key) => key + 1);
    } catch (cause) {
      setError(describeCategoryError(cause));
      setConfirmDelete(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="page-header">
        <h1>Категории</h1>
        <Button disabled={pending} onClick={openCreate}>
          Создать категорию
        </Button>
      </div>

      {error && status !== 'error' && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}

      {status === 'loading' && (
        <LoadingState description="Загружаем категории." />
      )}
      {status === 'error' && (
        <ErrorState
          description={error}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      )}

      {status === 'ready' && categories?.length === 0 && (
        <EmptyState title="Категорий пока нет" />
      )}

      {status === 'ready' && categories && categories.length > 0 && (
        <ul className="category-list">
          {categories.map((category) => (
            <li className="category-item" key={category.id}>
              <div>
                <h2>{category.name}</h2>
                {category.description && <p>{category.description}</p>}
                <p className="category-item__meta">
                  {category.archivedAt ? 'В архиве' : 'Активна'}
                </p>
              </div>
              <div className="category-item__actions">
                <Button
                  disabled={pending}
                  variant="secondary"
                  onClick={() => openEdit(category)}
                >
                  Изменить
                </Button>
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() =>
                    void (category.archivedAt
                      ? toggleArchive(category)
                      : prepareArchive(category))
                  }
                >
                  {category.archivedAt ? 'Восстановить' : 'Архивировать'}
                </Button>
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => setConfirmDelete(category)}
                >
                  Удалить
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={formOpen}
        title={editing ? 'Изменить категорию' : 'Новая категория'}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      >
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          <TextField
            label="Название"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={200}
            required
          />
          <Textarea
            label="Описание"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={1000}
            rows={3}
          />
          {formError && (
            <p className="field__error" role="alert">
              {formError}
            </p>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? 'Сохраняем…' : 'Сохранить'}
          </Button>
        </form>
      </Modal>

      <Modal
        open={archive !== null}
        title="Архивировать категорию?"
        onClose={() => setArchive(null)}
      >
        {archive && (
          <>
            <p>
              Категория «{archive.category.name}». Будет удалено черновиков:{' '}
              {archive.total}. Восстановление категории не вернёт черновики.
            </p>
            <div className="modal__actions">
              <Button variant="secondary" onClick={() => setArchive(null)}>
                Отмена
              </Button>
              <Button
                disabled={pending}
                onClick={() => void toggleArchive(archive.category)}
              >
                Архивировать
              </Button>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={confirmDelete !== null}
        title="Удалить категорию?"
        onClose={() => setConfirmDelete(null)}
      >
        <p>
          Категория «{confirmDelete?.name}» будет удалена, если нет связанных
          событий.
        </p>
        <div className="modal__actions">
          <Button disabled={pending} onClick={() => void confirmRemoval()}>
            Удалить
          </Button>
        </div>
      </Modal>
    </>
  );
}
