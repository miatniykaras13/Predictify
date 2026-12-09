import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../../../shared/api/apiRequest';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Textarea,
  TextField,
} from '../../../shared/ui';
import {
  archiveCategory,
  createCategory,
  deleteCategory,
  listCategories,
  restoreCategory,
  updateCategory,
  type Category,
} from './api';

type LoadStatus = 'loading' | 'ready' | 'error';

type Confirmation = {
  category: Category;
  kind: 'archive' | 'restore' | 'delete';
};

export function describeCategoryError(error: unknown, action: string): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'Войдите в аккаунт администратора, чтобы управлять категориями.';
    }
    if (error.status === 403) {
      return 'Недостаточно прав. Раздел доступен только администратору.';
    }
    if (error.status === 409) {
      return 'Конфликт: категория с таким названием уже существует или связана с событиями.';
    }
    if (error.status === 404) {
      return 'Категория не найдена. Обновите список.';
    }
    if (error.status === 400) {
      return 'Проверьте введённые данные.';
    }
    if (error.kind === 'network') {
      return error.message;
    }
  }
  return `Не удалось ${action}. Повторите попытку.`;
}

export function CategoriesAdminPage() {
  const [items, setItems] = useState<Category[]>([]);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [loadError, setLoadError] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');

  const [editing, setEditing] = useState<Category | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');

  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError('');
    try {
      const response = await listCategories();
      setItems(response.items);
      setStatus('ready');
    } catch (error) {
      setLoadError(describeCategoryError(error, 'загрузить категории'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(
    action: () => Promise<unknown>,
    failure: string,
    onSuccess: () => void,
  ) {
    setPending(true);
    setFormError('');
    try {
      await action();
      onSuccess();
      await load();
    } catch (error) {
      setFormError(describeCategoryError(error, failure));
    } finally {
      setPending(false);
    }
  }

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(
      () =>
        createCategory({
          name,
          description: description.trim() || null,
        }),
      'создать категорию',
      () => {
        setName('');
        setDescription('');
      },
    );
  }

  function openEditor(category: Category) {
    setFormError('');
    setEditing(category);
    setEditName(category.name);
    setEditDescription(category.description ?? '');
  }

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    void run(
      () =>
        updateCategory(editing.id, {
          name: editName,
          description: editDescription.trim() || null,
        }),
      'изменить категорию',
      () => setEditing(null),
    );
  }

  function openConfirmation(category: Category, kind: Confirmation['kind']) {
    setFormError('');
    setReason('');
    setConfirmation({ category, kind });
  }

  function submitConfirmation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmation) return;
    const { category, kind } = confirmation;

    void run(
      () =>
        kind === 'archive'
          ? archiveCategory(category.id, reason)
          : kind === 'restore'
            ? restoreCategory(category.id, reason)
            : deleteCategory(category.id),
      kind === 'delete' ? 'удалить категорию' : 'изменить состояние категории',
      () => setConfirmation(null),
    );
  }

  if (status === 'loading') {
    return (
      <>
        <h1>Категории</h1>
        <LoadingState description="Загружаем список категорий." />
      </>
    );
  }

  if (status === 'error') {
    return (
      <>
        <h1>Категории</h1>
        <ErrorState description={loadError} onRetry={() => void load()} />
      </>
    );
  }

  const confirmationTitle =
    confirmation?.kind === 'delete'
      ? 'Удалить категорию'
      : confirmation?.kind === 'restore'
        ? 'Восстановить категорию'
        : 'Архивировать категорию';

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Категории</h1>
          <p>
            Создавайте категории, меняйте описания, архивируйте и удаляйте их.
          </p>
        </div>
        <p className="page-heading__count">Всего: {items.length}</p>
      </div>

      <section className="admin-panel" aria-labelledby="create-category-title">
        <h2 id="create-category-title">Новая категория</h2>
        <form className="auth-form" onSubmit={submitCreate}>
          <TextField
            label="Название"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            required
          />
          <Textarea
            label="Описание"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={2000}
            rows={3}
          />
          {formError && !editing && !confirmation && (
            <p className="field__error" role="alert">
              {formError}
            </p>
          )}
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? 'Создаём…' : 'Создать категорию'}
            </Button>
          </div>
        </form>
      </section>

      <section className="admin-panel" aria-labelledby="category-list-title">
        <h2 id="category-list-title">Список категорий</h2>
        {items.length === 0 ? (
          <EmptyState
            title="Категорий пока нет"
            description="Создайте первую категорию, чтобы затем добавлять в неё события."
          />
        ) : (
          <ul className="category-list">
            {items.map((category) => (
              <li className="category-card" key={category.id}>
                <div>
                  <h3>{category.name}</h3>
                  <p className="category-card__state">
                    {category.archived ? 'В архиве' : 'Активна'}
                  </p>
                  {category.description && <p>{category.description}</p>}
                </div>
                <div className="category-card__actions">
                  <Button
                    variant="secondary"
                    onClick={() => openEditor(category)}
                    disabled={pending}
                  >
                    Изменить
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      openConfirmation(
                        category,
                        category.archived ? 'restore' : 'archive',
                      )
                    }
                    disabled={pending}
                  >
                    {category.archived ? 'Восстановить' : 'Архивировать'}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => openConfirmation(category, 'delete')}
                    disabled={pending}
                  >
                    Удалить
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal
        open={editing !== null}
        title="Изменить категорию"
        onClose={() => {
          setEditing(null);
          setFormError('');
        }}
      >
        <form className="auth-form" onSubmit={submitEdit}>
          <TextField
            label="Название"
            value={editName}
            onChange={(event) => setEditName(event.target.value)}
            maxLength={120}
            required
          />
          <Textarea
            label="Описание"
            value={editDescription}
            onChange={(event) => setEditDescription(event.target.value)}
            maxLength={2000}
            rows={3}
          />
          {formError && editing && (
            <p className="field__error" role="alert">
              {formError}
            </p>
          )}
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? 'Сохраняем…' : 'Сохранить'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={confirmation !== null}
        title={confirmationTitle}
        onClose={() => {
          setConfirmation(null);
          setFormError('');
        }}
      >
        {confirmation && (
          <form className="auth-form" onSubmit={submitConfirmation}>
            {confirmation.kind === 'delete' ? (
              <p>
                Удалить категорию «{confirmation.category.name}»? Действие
                необратимо, а категорию с событиями удалить нельзя.
              </p>
            ) : (
              <>
                <p>
                  {confirmation.kind === 'restore'
                    ? 'Категория снова станет доступна для новых событий.'
                    : 'В архивной категории нельзя создавать и публиковать новые события.'}
                </p>
                <TextField
                  label="Причина"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={1000}
                  required
                />
              </>
            )}
            {formError && confirmation && (
              <p className="field__error" role="alert">
                {formError}
              </p>
            )}
            <div>
              <Button type="submit" disabled={pending}>
                {pending
                  ? 'Выполняем…'
                  : confirmation.kind === 'delete'
                    ? 'Удалить'
                    : confirmation.kind === 'restore'
                      ? 'Восстановить'
                      : 'Архивировать'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
