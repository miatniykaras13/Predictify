import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router';
import { getCategories, type Category } from '../categories/api';
import { statusLabels } from '../catalog/format';
import type { EventDetails } from '../catalog/api';
import { ErrorState, LoadingState } from '../../shared/ui';
import {
  deleteDraft,
  describeManageError,
  getManagedEvent,
  publishEvent,
  updateDraft,
  updatePublishedText,
  type DraftFields,
} from './api';

import { DraftForm, type DraftFormValues } from './DraftForm';
import { OutcomeEditor } from './OutcomeEditor';
import { EventImageEditor } from './EventImageEditor';
import { EventHistory } from './EventHistory';
import { PublishedEventForm } from './PublishedEventForm';

function toLocalInput(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIso(value: string) {
  return value ? new Date(value).toISOString() : null;
}

function formFromEvent(card: EventDetails): DraftFormValues {
  return {
    categoryId: String(card.category.id),
    question: card.question ?? '',
    description: card.description ?? '',
    criteria: card.criteria ?? '',
    verificationSource: card.verificationSource ?? '',
    closesAt: toLocalInput(card.closesAt),
    expectedResultAt: toLocalInput(card.expectedResultAt),
  };
}

export function DraftEditorPage({ eventId }: { eventId: string }) {
  const categoryIds = useOutletContext<number[] | null>();
  const navigate = useNavigate();
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [kind, setKind] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [pending, setPending] = useState(false);

  const [form, setForm] = useState<DraftFormValues | null>(null);
  const [outcomeNames, setOutcomeNames] = useState<
    Record<number, string | undefined>
  >({});
  const [outcomeName, setOutcomeName] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setKind('loading');
    void Promise.all([getManagedEvent(eventId, signal), getCategories(signal)])
      .then(([card, list]) => {
        if (signal.aborted) return;
        setEvent(card);
        setCategories(list);
        setForm(formFromEvent(card));
        setKind('ready');
      })
      .catch((cause) => {
        if (signal.aborted) return;
        setError(describeManageError(cause));
        setKind('error');
      });
    return () => controller.abort();
  }, [eventId, reloadKey]);

  async function run(action: () => Promise<unknown>, refresh = true) {
    setPending(true);
    setError('');
    try {
      await action();
      try {
        if (refresh) setEvent(await getManagedEvent(eventId));
      } catch {
        setError('Изменение сохранено. Не удалось обновить карточку.');
      }
      return true;
    } catch (cause) {
      setError(describeManageError(cause));
      return false;
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    setPending(true);
    setError('');
    try {
      await deleteDraft(Number(eventId));
      navigate('/admin/events');
    } catch (cause) {
      setError(describeManageError(cause));
      setPending(false);
    }
  }

  async function save(eventForm: FormEvent<HTMLFormElement>) {
    eventForm.preventDefault();
    if (!event || !form) return;
    const initial = formFromEvent(event);
    const body: DraftFields = {
      categoryId: Number(form.categoryId),
      question: form.question.trim() || null,
      description: form.description.trim() || null,
      criteria: form.criteria.trim() || null,
      verificationSource: form.verificationSource.trim() || null,
      ...(initial.closesAt === form.closesAt
        ? {}
        : { closesAt: toIso(form.closesAt) }),
      ...(initial.expectedResultAt === form.expectedResultAt
        ? {}
        : { expectedResultAt: toIso(form.expectedResultAt) }),
    };
    await run(async () => {
      const updated = await updateDraft(Number(eventId), body);
      setEvent(updated);
      setForm(formFromEvent(updated));
    }, false);
  }

  if (kind === 'loading')
    return <LoadingState description="Загружаем событие." />;
  if (kind === 'error' || !event || !form)
    return (
      <>
        <ErrorState
          description={error}
          onRetry={() => setReloadKey((key) => key + 1)}
        />
        <Link to="/admin/events">Вернуться в панель событий</Link>
      </>
    );

  if (categoryIds && !categoryIds.includes(event.category.id))
    return <ErrorState description="Нет доступа к категории события." />;

  const draft = event.status === 'draft';
  const savedForm = formFromEvent(event);
  const dirty =
    Object.keys(savedForm).some((key) => {
      const field = key as keyof typeof savedForm;
      return savedForm[field] !== form[field];
    }) ||
    outcomeName.trim() !== '' ||
    event.outcomes.some(
      ({ id, name }) => (outcomeNames[id]?.trim() ?? name) !== name,
    );
  const activeCategories = categories.filter(
    (category) =>
      category.archivedAt === null &&
      (categoryIds === null || categoryIds.includes(category.id)),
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
        <DraftForm
          form={form}
          setForm={setForm}
          activeCategories={activeCategories}
          pending={pending}
          dirty={dirty}
          onSave={(formEvent) => void save(formEvent)}
          onPublish={() =>
            void run(
              async () => setEvent(await publishEvent(Number(eventId))),
              false,
            )
          }
          onRemove={() => void remove()}
        />
      ) : event.status !== 'calculating' ? (
        <PublishedEventForm
          event={event}
          pending={pending}
          onSave={(fields) =>
            run(async () => {
              setEvent(await updatePublishedText(event.id, fields));
            }, false)
          }
        />
      ) : null}

      <OutcomeEditor
        eventId={event.id}
        outcomes={event.outcomes}
        draft={draft}
        pending={pending}
        edits={outcomeNames}
        onEdit={(id, value) =>
          setOutcomeNames((names) => ({ ...names, [id]: value }))
        }
        outcomeName={outcomeName}
        setOutcomeName={setOutcomeName}
        run={run}
      />
      <EventImageEditor event={event} pending={pending} run={run} />

      <EventHistory eventId={event.id} updatedAt={event.updatedAt} />

      {!draft && (
        <Link to={`/events/${event.id}`}>Открыть публичную карточку</Link>
      )}
    </>
  );
}
