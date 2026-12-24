import { useState, type FormEvent } from 'react';
import { Button, Textarea, TextField } from '../../shared/ui';
import type { EventDetails } from '../catalog/api';
import { formatDateTime } from '../catalog/format';
import type { PublishedTextFields } from './api';

type Props = {
  event: EventDetails;
  pending: boolean;
  onSave: (fields: PublishedTextFields) => Promise<boolean>;
};

export function PublishedEventForm({ event, pending, onSave }: Props) {
  const [edits, setEdits] = useState<{
    question?: string;
    description?: string;
  }>({});
  const question = edits.question ?? event.question ?? '';
  const description = edits.description ?? event.description ?? '';
  const fields: PublishedTextFields = {};
  if (edits.question !== undefined && question.trim() !== event.question)
    fields.question = question.trim();
  if (
    edits.description !== undefined &&
    (description.trim() || null) !== event.description
  )
    fields.description = description.trim() || null;

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (pending || !question.trim() || !Object.keys(fields).length) return;
    if (await onSave(fields)) setEdits({});
  }

  return (
    <>
      <form className="draft-form" onSubmit={(form) => void submit(form)}>
        <h2>Уточнение опубликованного события</h2>
        <p>
          Исправляйте опечатки и уточняйте пояснение без изменения смысла
          события.
        </p>
        <TextField
          label="Вопрос"
          required
          maxLength={500}
          disabled={pending}
          value={question}
          onChange={(change) =>
            setEdits({ ...edits, question: change.target.value })
          }
        />
        <Textarea
          label="Пояснение"
          maxLength={4000}
          rows={3}
          disabled={pending}
          value={description}
          onChange={(change) =>
            setEdits({ ...edits, description: change.target.value })
          }
        />
        <div className="category-item__actions">
          <Button
            type="submit"
            disabled={
              pending || !question.trim() || !Object.keys(fields).length
            }
          >
            Сохранить уточнение
          </Button>
        </div>
      </form>
      <section className="editor-section">
        <h2>Зафиксированные условия</h2>
        <dl>
          <dt>Категория</dt>
          <dd>{event.category.name}</dd>
          <dt>Приём прогнозов до</dt>
          <dd>{formatDateTime(event.closesAt)}</dd>
          <dt>Ожидаемый результат</dt>
          <dd>{formatDateTime(event.expectedResultAt)}</dd>
          <dt>Критерии</dt>
          <dd>{event.criteria ?? '—'}</dd>
          <dt>Источник проверки</dt>
          <dd>{event.verificationSource ?? '—'}</dd>
        </dl>
      </section>
    </>
  );
}
