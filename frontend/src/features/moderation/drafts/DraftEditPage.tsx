import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Button,
  ErrorState,
  LoadingState,
  Textarea,
  TextField,
} from '../../../shared/ui';
import { listPublicCategories, type PublicCategory } from '../../events/api';
import { formatEventDate } from '../../events/format';
import {
  deleteDraft,
  getDraft,
  publishDraft,
  updateDraft,
  type Draft,
  type DraftInput,
} from './api';
import {
  describeDraftError,
  fromDateTimeInput,
  toDateTimeInput,
} from './format';

type LoadStatus = 'loading' | 'ready' | 'error';

type FormState = {
  categoryId: string;
  question: string;
  clarification: string;
  predictionsCloseAt: string;
  expectedResultAt: string;
  resolutionCriteria: string;
  resolutionSource: string;
  imageUrl: string;
  outcomes: { key: number; label: string }[];
};

let outcomeKey = 1;

function toForm(draft: Draft): FormState {
  return {
    categoryId: draft.categoryId,
    question: draft.question ?? '',
    clarification: draft.clarification ?? '',
    predictionsCloseAt: toDateTimeInput(draft.predictionsCloseAt),
    expectedResultAt: toDateTimeInput(draft.expectedResultAt),
    resolutionCriteria: draft.resolutionCriteria ?? '',
    resolutionSource: draft.resolutionSource ?? '',
    imageUrl: draft.imageUrl ?? '',
    outcomes:
      draft.outcomes.length > 0
        ? draft.outcomes.map((outcome) => ({
            key: outcomeKey++,
            label: outcome.label,
          }))
        : [
            { key: outcomeKey++, label: '' },
            { key: outcomeKey++, label: '' },
          ],
  };
}

function toInput(form: FormState): DraftInput {
  return {
    categoryId: form.categoryId || undefined,
    question: form.question.trim() || null,
    clarification: form.clarification.trim() || null,
    predictionsCloseAt: fromDateTimeInput(form.predictionsCloseAt),
    expectedResultAt: fromDateTimeInput(form.expectedResultAt),
    resolutionCriteria: form.resolutionCriteria.trim() || null,
    resolutionSource: form.resolutionSource.trim() || null,
    imageUrl: form.imageUrl.trim() || null,
    outcomes: form.outcomes
      .map((outcome) => ({ label: outcome.label.trim() }))
      .filter((outcome) => outcome.label.length > 0),
  };
}

export function DraftEditPage() {
  const { draftId = '' } = useParams();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [loadError, setLoadError] = useState('');
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState('');
  const [savedAt, setSavedAt] = useState('');

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError('');
    try {
      const response = await getDraft(draftId);
      setDraft(response);
      setForm(toForm(response));
      setSavedAt(response.updatedAt);
      setStatus('ready');
    } catch (error) {
      setLoadError(describeDraftError(error));
      setStatus('error');
    }
  }, [draftId]);

  useEffect(() => {
    void load();
    listPublicCategories()
      .then((response) =>
        setCategories(response.items.filter((category) => !category.archived)),
      )
      .catch(() => undefined);
  }, [load]);

  function patchForm(changes: Partial<FormState>) {
    setForm((current) => (current ? { ...current, ...changes } : current));
  }

  function setOutcome(key: number, label: string) {
    setForm((current) =>
      current
        ? {
            ...current,
            outcomes: current.outcomes.map((outcome) =>
              outcome.key === key ? { ...outcome, label } : outcome,
            ),
          }
        : current,
    );
  }

  function addOutcome() {
    setForm((current) =>
      current
        ? {
            ...current,
            outcomes: [...current.outcomes, { key: outcomeKey++, label: '' }],
          }
        : current,
    );
  }

  function removeOutcome(key: number) {
    setForm((current) =>
      current
        ? {
            ...current,
            outcomes: current.outcomes.filter((outcome) => outcome.key !== key),
          }
        : current,
    );
  }

  async function submitSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    setPending(true);
    setFormError('');
    try {
      const updated = await updateDraft(draftId, toInput(form));
      setDraft(updated);
      setSavedAt(updated.updatedAt);
    } catch (error) {
      setFormError(describeDraftError(error));
    } finally {
      setPending(false);
    }
  }

  async function submitPublish() {
    if (!form) return;
    setPending(true);
    setFormError('');
    try {
      await updateDraft(draftId, toInput(form));
      const published = await publishDraft(draftId);
      navigate(`/events/${published.id}`);
    } catch (error) {
      setFormError(describeDraftError(error));
    } finally {
      setPending(false);
    }
  }

  async function submitDelete() {
    setPending(true);
    setFormError('');
    try {
      await deleteDraft(draftId);
      navigate('/moderation/drafts');
    } catch (error) {
      setFormError(describeDraftError(error));
    } finally {
      setPending(false);
    }
  }

  if (status === 'loading') {
    return (
      <>
        <h1>Черновик</h1>
        <LoadingState description="Загружаем черновик." />
      </>
    );
  }

  if (status === 'error' || !form || !draft) {
    return (
      <>
        <h1>Черновик</h1>
        <ErrorState description={loadError} onRetry={() => void load()} />
      </>
    );
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Черновик №{draft.id}</h1>
          <p>
            Заполните условия и опубликуйте событие. Смысл вопроса, категория,
            исходы, срок приёма и критерии фиксируются при публикации.
          </p>
        </div>
        <Link to="/moderation/drafts">
          <Button variant="secondary">К списку черновиков</Button>
        </Link>
      </div>

      <form className="auth-form draft-form" onSubmit={submitSave}>
        <section className="admin-panel" aria-labelledby="draft-basics">
          <h2 id="draft-basics">Событие</h2>
          <div className="field">
            <label htmlFor="draft-category">Категория</label>
            <select
              id="draft-category"
              value={form.categoryId}
              onChange={(event) =>
                patchForm({ categoryId: event.target.value })
              }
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
            value={form.question}
            onChange={(event) => patchForm({ question: event.target.value })}
            maxLength={500}
            required
          />
          <Textarea
            label="Уточнение (необязательно)"
            value={form.clarification}
            onChange={(event) =>
              patchForm({ clarification: event.target.value })
            }
            maxLength={2000}
            rows={3}
          />
        </section>

        <section className="admin-panel" aria-labelledby="draft-timing">
          <h2 id="draft-timing">Сроки и правила</h2>
          <TextField
            label="Приём прогнозов до"
            type="datetime-local"
            value={form.predictionsCloseAt}
            onChange={(event) =>
              patchForm({ predictionsCloseAt: event.target.value })
            }
            required
          />
          <TextField
            label="Ожидаемая дата результата"
            type="datetime-local"
            value={form.expectedResultAt}
            onChange={(event) =>
              patchForm({ expectedResultAt: event.target.value })
            }
            required
          />
          <Textarea
            label="Критерии проверки"
            value={form.resolutionCriteria}
            onChange={(event) =>
              patchForm({ resolutionCriteria: event.target.value })
            }
            maxLength={2000}
            rows={3}
            required
          />
          <TextField
            label="Источник проверки"
            value={form.resolutionSource}
            onChange={(event) =>
              patchForm({ resolutionSource: event.target.value })
            }
            maxLength={2000}
            required
          />
          <TextField
            label="Ссылка на изображение (необязательно)"
            type="url"
            value={form.imageUrl}
            onChange={(event) => patchForm({ imageUrl: event.target.value })}
            maxLength={2048}
            placeholder="https://…"
          />
        </section>

        <section className="admin-panel" aria-labelledby="draft-outcomes">
          <h2 id="draft-outcomes">Исходы</h2>
          <p className="draft-form__hint">
            Нужно минимум два уникальных взаимоисключающих исхода.
          </p>
          <ul className="outcome-editor">
            {form.outcomes.map((outcome, index) => (
              <li key={outcome.key}>
                <TextField
                  label={`Исход ${index + 1}`}
                  value={outcome.label}
                  onChange={(event) =>
                    setOutcome(outcome.key, event.target.value)
                  }
                  maxLength={120}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => removeOutcome(outcome.key)}
                  disabled={form.outcomes.length <= 1}
                >
                  Убрать
                </Button>
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={addOutcome}
              disabled={form.outcomes.length >= 20}
            >
              Добавить исход
            </Button>
          </div>
        </section>

        {formError && (
          <p className="field__error" role="alert">
            {formError}
          </p>
        )}

        <div className="draft-form__actions">
          <Button type="submit" disabled={pending}>
            {pending ? 'Сохраняем…' : 'Сохранить'}
          </Button>
          <Button
            type="button"
            onClick={() => void submitPublish()}
            disabled={pending}
          >
            Опубликовать
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void submitDelete()}
            disabled={pending}
          >
            Удалить черновик
          </Button>
        </div>
        <p className="draft-form__hint">
          Последнее сохранение: {formatEventDate(savedAt)}
        </p>
      </form>
    </>
  );
}
