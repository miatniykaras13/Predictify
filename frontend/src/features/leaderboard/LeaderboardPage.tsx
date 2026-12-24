import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button, EmptyState, ErrorState, LoadingState } from '../../shared/ui';
import { session } from '../auth/session';
import { useSessionStatus } from '../auth/useSessionStatus';
import { getCategories, type Category } from '../categories/api';
import { getLeaderboard, getMyRank, type Leaderboard, type Rank } from './api';

const pageSize = 20;
const number = new Intl.NumberFormat('ru');

export function LeaderboardPage() {
  const [categories, setCategories] = useState<Category[]>();
  const [categoryError, setCategoryError] = useState(false);
  const [categoryId, setCategoryId] = useState<number>();
  const [reload, setReload] = useState(0);
  const status = useSessionStatus();
  const userId = status === 'signed-in' ? session.getUserId() : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getCategories(signal).then(
      (items) => {
        if (!signal.aborted) {
          setCategories(items);
          setCategoryError(false);
        }
      },
      () => {
        if (!signal.aborted) setCategoryError(true);
      },
    );
    return () => controller.abort();
  }, [reload]);

  return (
    <>
      <h1>Рейтинг</h1>
      <div className="filters">
        <div className="field">
          <label htmlFor="leaderboard-category">Категория</label>
          <select
            id="leaderboard-category"
            value={categoryId ?? ''}
            disabled={!categories}
            onChange={(event) => {
              const { value } = event.target;
              setCategoryId(value ? Number(value) : undefined);
            }}
          >
            <option value="">Все категории</option>
            {categories?.map(({ id, name, archivedAt }) => (
              <option key={id} value={id}>
                {name}
                {archivedAt && ' (в архиве)'}
              </option>
            ))}
          </select>
        </div>
        <Button
          variant="secondary"
          onClick={() => setReload((value) => value + 1)}
        >
          Обновить рейтинг
        </Button>
      </div>
      {categoryError && (
        <p role="alert">Не удалось загрузить список категорий.</p>
      )}
      {userId !== undefined && (
        <MyRank
          key={`${userId}:${categoryId ?? ''}:${reload}`}
          categoryId={categoryId}
        />
      )}
      {status === 'guest' && (
        <p>
          <Link to="/login">Войдите, чтобы узнать своё место</Link>
        </p>
      )}
      <Rankings
        key={categoryId ?? 'all'}
        categoryId={categoryId}
        reload={reload}
        userId={userId}
      />
    </>
  );
}

function MyRank({ categoryId }: { categoryId: number | undefined }) {
  const [rank, setRank] = useState<Rank>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getMyRank(categoryId, signal).then(
      (result) => {
        if (!signal.aborted) setRank(result);
      },
      () => {
        if (!signal.aborted) setError(true);
      },
    );
    return () => controller.abort();
  }, [categoryId]);

  return (
    <section className="leaderboard-me">
      <h2>Моё место</h2>
      {error ? (
        <p role="alert">Не удалось узнать ваше место. Обновите рейтинг.</p>
      ) : rank ? (
        <p role="status">
          {rank.rank === null ? (
            'У вас пока нет места в этом рейтинге.'
          ) : (
            <>
              <strong>{number.format(rank.rank)} место</strong> ·{' '}
              {number.format(rank.points)} очков · Верных прогнозов:{' '}
              {number.format(rank.correctCount)}
            </>
          )}
        </p>
      ) : (
        <p role="status">Ищем ваше место…</p>
      )}
    </section>
  );
}

function Rankings({
  categoryId,
  reload,
  userId,
}: {
  categoryId: number | undefined;
  reload: number;
  userId: number | undefined;
}) {
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    offset: number;
    reload: number;
    retry: number;
    page?: Leaderboard;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getLeaderboard({ categoryId, limit: pageSize, offset }, signal).then(
      (page) => {
        if (signal.aborted) return;
        if (offset > 0 && !page.items.length) {
          setOffset(
            Math.max(0, Math.floor((page.total - 1) / pageSize) * pageSize),
          );
          return;
        }
        setResult({ offset, reload, retry, page });
      },
      () => {
        if (!signal.aborted) setResult({ offset, reload, retry });
      },
    );
    return () => controller.abort();
  }, [categoryId, offset, reload, retry]);

  if (
    !result ||
    result.offset !== offset ||
    result.reload !== reload ||
    result.retry !== retry
  )
    return <LoadingState description="Загружаем рейтинг." />;
  if (!result.page)
    return (
      <ErrorState
        title="Не удалось загрузить рейтинг"
        onRetry={() => setRetry((value) => value + 1)}
      />
    );
  const { items, total } = result.page;
  if (!items.length)
    return (
      <EmptyState
        title="Рейтинг пока пуст"
        description="Здесь появятся участники с рассчитанными прогнозами."
      />
    );

  return (
    <>
      <div
        className="leaderboard-table-wrap"
        role="region"
        aria-label="Таблица рейтинга"
        tabIndex={0}
      >
        <table className="leaderboard-table">
          <thead>
            <tr>
              <th scope="col">Место</th>
              <th scope="col">Участник</th>
              <th scope="col">Очки</th>
              <th scope="col">Верные прогнозы</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ rank, user, points, correctCount }) => (
              <tr
                key={user.id}
                className={
                  user.id === userId ? 'leaderboard-row--me' : undefined
                }
              >
                <td>{number.format(rank)}</td>
                <th scope="row">
                  <span className="leaderboard-user">
                    {user.avatarUrl && (
                      <img
                        src={user.avatarUrl}
                        alt=""
                        width={32}
                        height={32}
                        loading="lazy"
                      />
                    )}
                    <span>
                      {user.displayName}
                      {user.id === userId && ' (вы)'}
                    </span>
                  </span>
                </th>
                <td>{number.format(points)}</td>
                <td>{number.format(correctCount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > pageSize && (
        <nav className="catalog-pager" aria-label="Страницы рейтинга">
          <Button
            variant="secondary"
            disabled={offset === 0}
            onClick={() => setOffset(offset - pageSize)}
          >
            Назад
          </Button>
          <span>
            {number.format(offset + 1)}–{number.format(offset + items.length)}{' '}
            из {number.format(total)}
          </span>
          <Button
            variant="secondary"
            disabled={offset + pageSize >= total}
            onClick={() => setOffset(offset + pageSize)}
          >
            Далее
          </Button>
        </nav>
      )}
    </>
  );
}
