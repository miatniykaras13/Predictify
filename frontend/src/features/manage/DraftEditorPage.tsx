import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { getCategories, type Category } from '../categories/api';
import { statusLabels } from '../catalog/format';
import type { EventDetails } from '../catalog/api';
import {
  Button,
  ErrorState,
  LoadingState,
  Textarea,
  TextField,
} from '../../shared/ui';
import {
  addOutcome,
  deleteDraft,
  deleteImage,
  deleteOutcome,
  describeManageError,
  getManagedEvent,
  patchOutcome,
  publishEvent,
  updateDraft,
  uploadImage,
  type DraftFields,
} from './api';

function toLocalInput(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIso(value: string) {
  return value ? new Date(value).toISOString() : null;
}

export function DraftEditorPage() {
  const { eventId = '' } = useParams();
  const navigate = useNavigate();
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [kind, setKind] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [pending, setPending] = useState(false);

  const [form, setForm] = useState({
    categoryId: '',
    question: '',
    description: '',
    criteria: '',
    verificationSource: '',
    closesAt: '',
    expectedResultAt: '',
  });
  const [outcomeNames, setOutcomeNames] = useState<Record<number, string>>({});
  const [outcomeName, setOutcomeName] = useState('');

  const load = useCallback(async () => {
    setKind('loading');
    setError('');
    try {
      const controller = new AbortController();
      const [card, list] = await Promise.all([
        getManagedEvent(eventId, controller.signal),
        getCategories(controller.signal),
      ]);
      setEvent(card);
      setCategories(list);
      setForm({
        categoryId: String(card.category.id),
        question: card.question ?? '',
        description: card.description ?? '',
        criteria: card.criteria ?? '',
        verificationSource: card.verificationSource ?? '',
        closesAt: toLocalInput(card.closesAt),
        expectedResultAt: toLocalInput(card.expectedResultAt),
      });
      setOutcomeNames(
        Object.fromEntries(
          card.outcomes.map((outcome) => [outcome.id, outcome.name]),
        ),
      );
      setKind('ready');
    } catch (cause) {
      setError(describeManageError(cause));
      setKind('error');
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function run(action: () => Promise<unknown>) {
    setPending(true);
    setError('');
    try {
      await action();
      await load();
      return true;
    } catch (cause) {
      setError(describeManageError(cause));
      return false;
    } finally {
      setPending(false);
    }
  }

  async function save(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    const body: DraftFields = {
      categoryId: Number(form.categoryId),
      question: form.question.trim() || null,
      description: form.description.trim() || null,
      criteria: form.criteria.trim() || null,
      verificationSource: form.verificationSource.trim() || null,
      closesAt: toIso(form.closesAt),
      expectedResultAt: toIso(form.expectedResultAt),
    };
    await run(() => updateDraft(Number(eventId), body));
  }

  if (kind === 'loading')
    return <LoadingState description="Загружаем черновик." />;
  if (kind === 'error' || !event)
    return (
      <>
        <ErrorState
          description={error}
          onRetry={() => setReloadKey((key) => key + 1)}
        />
        <Link to="/admin/events">Вернуться в панель событий</Link>
      </>
    );

  const draft = event.status === 'draft';
  const activeCategories = categories.filter(
    (category) =>
      category.archivedAt === null || category.id === event.category.id,
  );

  return (
    <>
      <p>
        <Link to="/admin/events">← Панель событий</Link>
      </p>
      <div className="page-header">
        <h1>{event.question ?? 'Черновик без вопроса'}</h1>
        <span className={`status-badge status-badge--${event.status}`}>
          {statusLabels[event.status]}
        </span>
      </div>

      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}

      {draft ? (
        <form
          className="draft-form"
          onSubmit={(formEvent) => void save(formEvent)}
        >
          <div className="field">
            <label htmlFor="editor-category">Категория</label>
            <select
              id="editor-category"
              value={form.categoryId}
              onChange={(changeEvent) =>
                setForm({ ...form, categoryId: changeEvent.target.value })
              }
              required
            >
              {activeCategories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                  {category.archivedAt ? ' (в архиве)' : ''}
                </option>
              ))}
            </select>
          </div>
          <TextField
            label="Вопрос"
            value={form.question}
            onChange={(changeEvent) =>
              setForm({ ...form, question: changeEvent.target.value })
            }
            maxLength={500}
          />
          <Textarea
            label="Описание"
            value={form.description}
            onChange={(changeEvent) =>
              setForm({ ...form, description: changeEvent.target.value })
            }
            maxLength={4000}
            rows={3}
          />
          <Textarea
            label="Критерии определения результата"
            value={form.criteria}
            onChange={(changeEvent) =>
              setForm({ ...form, criteria: changeEvent.target.value })
            }
            maxLength={4000}
            rows={3}
          />
          <TextField
            label="Источник проверки"
            value={form.verificationSource}
            onChange={(changeEvent) =>
              setForm({ ...form, verificationSource: changeEvent.target.value })
            }
            maxLength={1000}
          />
          <TextField
            label="Приём прогнозов до"
            type="datetime-local"
            value={form.closesAt}
            onChange={(changeEvent) =>
              setForm({ ...form, closesAt: changeEvent.target.value })
            }
          />
          <TextField
            label="Ожидаемый результат"
            type="datetime-local"
            value={form.expectedResultAt}
            onChange={(changeEvent) =>
              setForm({ ...form, expectedResultAt: changeEvent.target.value })
            }
          />
          <div className="category-item__actions">
            <Button type="submit" disabled={pending}>
              Сохранить черновик
            </Button>
            <Button
              disabled={pending}
              onClick={() => void run(() => publishEvent(Number(eventId)))}
            >
              Опубликовать
            </Button>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={async () => {
                if (await run(() => deleteDraft(Number(eventId))))
                  navigate('/admin/events');
              }}
            >
              Удалить черновик
            </Button>
          </div>
        </form>
      ) : (
        <p className="event-details__note">
          Событие опубликовано. Условия, категория, исходы и срок приёма
          зафиксированы.
        </p>
      )}

      <section className="editor-section">
        <h2>Исходы</h2>
        {draft ? (
          <>
            <ul className="outcome-list">
              {event.outcomes.map((outcome, index) => {
                const value = outcomeNames[outcome.id] ?? outcome.name;
                const changed = value.trim() !== outcome.name;
                return (
                  <li className="outcome-card" key={outcome.id}>
                    <TextField
                      label={`Исход ${outcome.position}`}
                      value={value}
                      onChange={(changeEvent) =>
                        setOutcomeNames({
                          ...outcomeNames,
                          [outcome.id]: changeEvent.target.value,
                        })
                      }
                      maxLength={200}
                    />
                    <div className="category-item__actions">
                      <Button
                        variant="secondary"
                        disabled={pending || !changed || !value.trim()}
                        onClick={() =>
                          void run(() =>
                            patchOutcome(outcome.id, { name: value.trim() }),
                          )
                        }
                      >
                        Сохранить
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={pending || index === 0}
                        onClick={() =>
                          void run(() =>
                            patchOutcome(outcome.id, {
                              position: outcome.position - 1,
                            }),
                          )
                        }
                      >
                        ↑
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={
                          pending || index === event.outcomes.length - 1
                        }
                        onClick={() =>
                          void run(() =>
                            patchOutcome(outcome.id, {
                              position: outcome.position + 1,
                            }),
                          )
                        }
                      >
                        ↓
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={pending}
                        onClick={() =>
                          void run(() => deleteOutcome(outcome.id))
                        }
                      >
                        Удалить
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <form
              className="category-item__actions"
              onSubmit={async (formEvent) => {
                formEvent.preventDefault();
                if (
                  outcomeName.trim() &&
                  (await run(() =>
                    addOutcome(Number(eventId), outcomeName.trim()),
                  ))
                )
                  setOutcomeName('');
              }}
            >
              <TextField
                label="Новый исход"
                value={outcomeName}
                onChange={(changeEvent) =>
                  setOutcomeName(changeEvent.target.value)
                }
                maxLength={200}
                required
              />
              <Button type="submit" disabled={pending}>
                Добавить
              </Button>
            </form>
          </>
        ) : (
          <ul className="outcome-list">
            {event.outcomes.map((outcome) => (
              <li className="outcome-card" key={outcome.id}>
                <span>{outcome.name}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="editor-section">
        <h2>Изображение</h2>
        {event.imageUrl ? (
          <img className="event-details__image" src={event.imageUrl} alt="" />
        ) : (
          <p>Изображение не добавлено.</p>
        )}
        <div className="category-item__actions">
          <label className="field">
            <span>Загрузить JPEG, PNG или WebP (до 5 МБ)</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={pending}
              onChange={(changeEvent) => {
                const file = changeEvent.target.files?.[0];
                changeEvent.target.value = '';
                if (file) void run(() => uploadImage(Number(eventId), file));
              }}
            />
          </label>
          {event.imageUrl && (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => void run(() => deleteImage(Number(eventId)))}
            >
              Удалить изображение
            </Button>
          )}
        </div>
      </section>

      {!draft && (
        <Link to={`/events/${event.id}`}>Открыть публичную карточку</Link>
      )}
    </>
  );
}
