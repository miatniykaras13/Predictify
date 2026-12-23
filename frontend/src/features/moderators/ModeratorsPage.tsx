import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router';
import { Button, LoadingState, Modal, TextField } from '../../shared/ui';
import { ApiError } from '../../shared/api/apiRequest';
import { session } from '../auth/session';
import { getCategories, type Category } from '../categories/api';

const roles = {
  user: 'Пользователь',
  moderator: 'Модератор',
  admin: 'Администратор',
};
type User = {
  id: number;
  displayName: string;
  role: keyof typeof roles;
  categoryIds: number[];
};
type Page = { items: User[]; total: number };
const limit = 10;

function categoryName(category: Category) {
  return category.name + (category.archivedAt ? ' (архив)' : '');
}
export function ModeratorProfile({ ids }: { ids: number[] }) {
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => {
    if (!ids.length) return;
    const controller = new AbortController();
    getCategories(controller.signal)
      .then(setCategories)
      .catch(() => {
        /* IDs remain visible if the catalog is unavailable. */
      });
    return () => controller.abort();
  }, [ids]);
  return (
    <section>
      <h2>Мои категории модерации</h2>
      {ids.length ? (
        <ul>
          {ids.map((id) => {
            const category = categories.find((item) => item.id === id);
            return (
              <li key={id}>
                {category ? categoryName(category) : 'Категория №' + id}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>Пока нет назначенных категорий.</p>
      )}
    </section>
  );
}

export function ModeratorsPage() {
  const { isAdmin } = useOutletContext<{ isAdmin: boolean | null }>();
  if (isAdmin === null) return <LoadingState />;
  if (!isAdmin)
    return (
      <p role="alert">
        Для управления модераторами нужны права администратора.
      </p>
    );
  return <Directory />;
}

function Directory() {
  const [query, setQuery] = useState({ search: '', role: '', offset: 0 });
  const [data, setData] = useState<{ page: Page; categories: Category[] }>();
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<{ user: User; categories: boolean }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams({
      search: query.search,
      limit: String(limit),
      offset: String(query.offset),
    });
    if (query.role) params.set('role', query.role);
    Promise.all([
      session.request<Page>('/users?' + params, { signal }),
      getCategories(signal),
    ])
      .then(([page, categories]) => {
        if (signal.aborted) return;
        if (!page.items.length && query.offset > 0) {
          setQuery({ ...query, offset: Math.max(0, query.offset - limit) });
          return;
        }
        setData({ page, categories });
      })
      .catch(() => {
        if (!signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [query]);
  function load(next: typeof query) {
    setData(undefined);
    setError(false);
    setNotice('');
    setQuery(next);
  }
  return (
    <section>
      <h1>Модераторы</h1>
      <form
        className="filters"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          load({
            search: String(form.get('search')).trim(),
            role: String(form.get('role')),
            offset: 0,
          });
        }}
      >
        <TextField
          name="search"
          label="Имя или ID пользователя"
          type="search"
          maxLength={100}
        />
        <div className="field">
          <label htmlFor="role-filter">Роль</label>
          <select id="role-filter" name="role">
            <option value="">Все роли</option>
            {Object.entries(roles).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit">Найти</Button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error ? (
        <p role="alert">
          Не удалось загрузить список.{' '}
          <Button onClick={() => load({ ...query })}>Повторить</Button>
        </p>
      ) : !data ? (
        <LoadingState />
      ) : (
        <>
          <p className="catalog-total">
            {data.page.total
              ? 'Найдено пользователей — ' + data.page.total
              : 'Пользователи не найдены'}
          </p>
          <ul className="category-list">
            {data.page.items.map((user) => (
              <li className="category-item" key={user.id}>
                <div>
                  <strong>{user.displayName}</strong>{' '}
                  <span className="category-item__meta">
                    #{user.id} · {roles[user.role]}
                  </span>
                  {user.role === 'moderator' && (
                    <p>
                      {data.categories
                        .filter((c) => user.categoryIds.includes(c.id))
                        .map(categoryName)
                        .join(', ') || 'Без категорий'}
                    </p>
                  )}
                </div>
                {user.role !== 'admin' && (
                  <div className="category-item__actions">
                    {user.role === 'moderator' && (
                      <Button
                        onClick={() => setDialog({ user, categories: true })}
                      >
                        Категории
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      onClick={() => setDialog({ user, categories: false })}
                    >
                      {user.role === 'user'
                        ? 'Назначить модератором'
                        : 'Снять роль'}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {data.page.total > limit && (
            <div className="category-item__actions">
              <Button
                disabled={!query.offset}
                onClick={() => load({ ...query, offset: query.offset - limit })}
              >
                Назад
              </Button>
              <Button
                disabled={query.offset + limit >= data.page.total}
                onClick={() => load({ ...query, offset: query.offset + limit })}
              >
                Далее
              </Button>
            </div>
          )}
          {dialog && (
            <Edit
              user={dialog.user}
              choices={dialog.categories ? data.categories : undefined}
              close={() => setDialog(undefined)}
              saved={(message) => {
                setDialog(undefined);
                load({ ...query });
                setNotice(message);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function Edit({
  user,
  choices,
  close,
  saved,
}: {
  user: User;
  choices?: Category[];
  close: () => void;
  saved: (message: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const promote = user.role === 'user';
  const title = choices
    ? 'Категории модератора'
    : promote
      ? 'Назначить модератором'
      : 'Снять роль модератора';
  return (
    <Modal
      open
      title={title}
      onClose={() => {
        if (!pending) close();
      }}
    >
      <strong>
        {user.displayName} · #{user.id}
      </strong>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setPending(true);
          setError('');
          try {
            const path = '/users/' + user.id;
            if (choices)
              await session.request(path + '/categories', {
                method: 'PUT',
                json: { categoryIds: form.getAll('category').map(Number) },
              });
            else
              await session.request(path + '/role', {
                method: 'PATCH',
                json: { role: promote ? 'moderator' : 'user' },
              });
            saved(
              choices
                ? 'Назначения сохранены.'
                : promote
                  ? 'Роль назначена. Теперь выберите категории модератора.'
                  : 'Роль и назначения сняты.',
            );
          } catch (e) {
            setError(
              e instanceof ApiError && [403, 404, 409].includes(e.status ?? 0)
                ? 'Права или данные изменились. Закройте окно и повторите поиск.'
                : 'Не удалось сохранить изменения. Повторите попытку.',
            );
            setPending(false);
          }
        }}
      >
        {choices ? (
          <>
            <p>
              Если снять все отметки, роль сохранится. В архиве можно завершать
              опубликованные события.
            </p>
            <fieldset disabled={pending} className="moderator-choices">
              <legend>Доступные категории</legend>
              {!choices.length && 'Категорий пока нет.'}
              {choices.map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    name="category"
                    value={c.id}
                    defaultChecked={user.categoryIds.includes(c.id)}
                  />{' '}
                  {categoryName(c)}
                </label>
              ))}
            </fieldset>
          </>
        ) : (
          <p>
            {promote
              ? 'После назначения роли выберите категории отдельно.'
              : 'Доступ ко всем категориям прекратится сразу. События и история сохранятся.'}
          </p>
        )}
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? 'Сохраняем…' : choices ? 'Сохранить' : title}
        </Button>
      </form>
    </Modal>
  );
}
