import { useEffect, useState } from 'react';
import { Button, ErrorState, LoadingState } from '../../shared/ui';
import { formatDateTime } from '../catalog/format';
import { getEventHistory, type AuditEntry } from './api';

const pageSize = 20;
const actionLabels: Record<string, string> = {
  'draft.created': 'Черновик создан',
  'draft.updated': 'Черновик изменён',
  'event.published': 'Событие опубликовано',
  'event.updated': 'Изменён текст события',
  'event.closed': 'Приём прогнозов закрыт досрочно',
  'event.auto_closed': 'Приём прогнозов закрыт по сроку',
  'event.cancelled': 'Событие отменено',
  'result.confirmed': 'Результат подтверждён',
  'result.corrected': 'Исход исправлен',
  'result.edited': 'Пояснение или источник изменены',
  'result.completed': 'Расчёт очков завершён',
  'event.image.updated': 'Изображение обновлено',
  'event.image.deleted': 'Изображение удалено',
};

function field(snapshot: unknown, key: string) {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const value = (snapshot as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

function HistoryChanges({ entry }: { entry: AuditEntry }) {
  if (entry.action !== 'event.updated' && entry.reason)
    return <p className="event-history__changes">{entry.reason}</p>;

  if (
    entry.action === 'event.image.updated' ||
    entry.action === 'event.image.deleted'
  ) {
    const before = field(entry.before, 'imageKey');
    const after = field(entry.after, 'imageKey');
    const label = after
      ? before
        ? 'Изображение заменено'
        : 'Изображение добавлено'
      : 'Изображение удалено';
    return (
      <details className="event-history__changes">
        <summary>{label} · версии файла</summary>
        <p>До: {before ? <code>{before}</code> : '—'}</p>
        <p>После: {after ? <code>{after}</code> : '—'}</p>
      </details>
    );
  }
  if (entry.action !== 'event.updated') return null;

  const changes = [
    { key: 'question', label: 'Вопрос' },
    { key: 'description', label: 'Пояснение' },
  ]
    .map(({ key, label }) => ({
      label,
      before: field(entry.before, key),
      after: field(entry.after, key),
    }))
    .filter(({ before, after }) => before !== after);
  return (
    <ul className="event-history__changes">
      {changes.map(({ label, before, after }) => (
        <li key={label}>
          {label}: «{before ?? '—'}» → «{after ?? '—'}»
        </li>
      ))}
    </ul>
  );
}

export function EventHistory({
  eventId,
  updatedAt,
}: {
  eventId: number;
  updatedAt: string;
}) {
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof getEventHistory>>>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setResult(undefined);
    setFailed(false);
    void getEventHistory(eventId, pageSize, offset, signal)
      .then((page) => {
        if (!signal.aborted) setResult(page);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [eventId, offset, retry, updatedAt]);

  return (
    <section className="editor-section">
      <h2>История изменений</h2>
      {failed ? (
        <ErrorState
          description="Не удалось загрузить историю изменений."
          onRetry={() => setRetry((value) => value + 1)}
        />
      ) : !result ? (
        <LoadingState description="Загружаем историю изменений." />
      ) : result.total === 0 ? (
        <p>Изменений пока нет.</p>
      ) : (
        <>
          <ol className="event-history" start={offset + 1}>
            {result.items.map((entry) => (
              <li key={entry.id}>
                <p className="event-history__meta">
                  {formatDateTime(entry.occurredAt)}
                  {entry.actorUserId !== null &&
                    ` · пользователь #${entry.actorUserId}`}
                  {' · '}
                  {actionLabels[entry.action] ?? entry.action}
                </p>
                <HistoryChanges entry={entry} />
              </li>
            ))}
          </ol>
          {result.total > pageSize && (
            <div className="category-item__actions">
              <Button
                disabled={offset === 0}
                onClick={() => setOffset(offset - pageSize)}
              >
                Назад
              </Button>
              <Button
                disabled={offset + pageSize >= result.total}
                onClick={() => setOffset(offset + pageSize)}
              >
                Далее
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
