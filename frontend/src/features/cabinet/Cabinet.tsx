import { useEffect, useState } from 'react';
import { Button } from '../../shared/ui';
import { getStats, type Stats } from './api';
import { ForecastHistory } from './ForecastHistory';

export function Cabinet({ path }: { path: string }) {
  const [stats, setStats] = useState<Stats>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const refresh = () => setReload((value) => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getStats(path, signal).then(
      (value) => {
        if (signal.aborted) return;
        setStats(value);
        setFailed(false);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [path, reload]);

  return (
    <section>
      <h1>Личный кабинет</h1>
      {failed && <p role="alert">Не удалось загрузить статистику.</p>}
      {stats && (
        <dl className="stats">
          <div>
            <dt>Баланс</dt>
            <dd>{stats.balance}</dd>
          </div>
          <div>
            <dt>Место</dt>
            <dd>{stats.rank ?? '—'}</dd>
          </div>
          <div>
            <dt>Точность</dt>
            <dd>{stats.accuracy === null ? '—' : `${stats.accuracy}%`}</dd>
          </div>
        </dl>
      )}
      <Button variant="secondary" onClick={refresh}>
        Обновить
      </Button>
      <ForecastHistory path={path} reload={reload} onRetry={refresh} />
    </section>
  );
}
