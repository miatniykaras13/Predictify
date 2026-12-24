import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button, EmptyState, ErrorState, LoadingState } from '../../shared/ui';
import {
  getHistory,
  statusLabels,
  type HistoryItem,
  type HistoryStatus,
} from './api';

type Page = { items: HistoryItem[]; total: number };

export function ForecastHistory({
  path,
  reload,
  onRetry,
}: {
  path: string;
  reload: number;
  onRetry: () => void;
}) {
  const [status, setStatus] = useState<HistoryStatus | ''>('');
  const [offset, setOffset] = useState(0);
  const key = `${status}:${offset}:${reload}`;
  const [loaded, setLoaded] = useState<{ key: string; page?: Page }>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getHistory(path, status, offset, signal).then(
      (page) => {
        if (!signal.aborted) setLoaded({ key, page });
      },
      () => {
        if (!signal.aborted) setLoaded({ key });
      },
    );
    return () => controller.abort();
  }, [path, status, offset, key]);

  const current = loaded?.key === key ? loaded : undefined;
  const page = current?.page;

  return (
    <>
      <h2>История прогнозов</h2>
      <div className="field">
        <label htmlFor="history-status">Статус</label>
        <select
          id="history-status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as HistoryStatus | '');
            setOffset(0);
          }}
        >
          <option value="">Все</option>
          {Object.entries(statusLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {!current && <LoadingState />}
      {current && !page && <ErrorState onRetry={onRetry} />}
      {page && !page.items.length && <EmptyState />}
      <ul className="history">
        {page?.items.map((item) => (
          <li key={item.forecastId}>
            <Link to={`/events/${item.eventId}`}>{item.question}</Link>
            <span>Ваш выбор: {item.outcome.name}</span>
            <span>Коэффициент: {item.appliedCoefficient.toFixed(2)}</span>
            <span>
              Результат:{' '}
              {item.eventStatus === 'calculating'
                ? 'Очки рассчитываются'
                : statusLabels[item.status]}
            </span>
            <span>Начислено: {item.pointsAwarded ?? '—'}</span>
          </li>
        ))}
      </ul>
      <div className="filters">
        <Button
          variant="secondary"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - 20))}
        >
          Назад
        </Button>
        <Button
          variant="secondary"
          disabled={!page || offset + 20 >= page.total}
          onClick={() => setOffset(offset + 20)}
        >
          Дальше
        </Button>
      </div>
    </>
  );
}
