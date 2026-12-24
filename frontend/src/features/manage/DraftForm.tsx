import type { FormEvent } from 'react';
import { Button, Textarea, TextField } from '../../shared/ui';
import type { Category } from '../categories/api';
import { timeZoneLabel } from '../catalog/format';

export type DraftFormValues = {
  categoryId: string;
  question: string;
  description: string;
  criteria: string;
  verificationSource: string;
  closesAt: string;
  expectedResultAt: string;
};

type Props = {
  form: DraftFormValues;
  setForm: (form: DraftFormValues) => void;
  activeCategories: Category[];
  pending: boolean;
  dirty: boolean;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  onPublish: () => void;
  onRemove: () => void;
};

export function DraftForm({
  form,
  setForm,
  activeCategories,
  pending,
  dirty,
  onSave,
  onPublish,
  onRemove,
}: Props) {
  return (
    <form className="draft-form" onSubmit={onSave}>
      <div className="field">
        <label htmlFor="editor-category">Категория</label>
        <select
          id="editor-category"
          value={form.categoryId}
          onChange={(changeEvent) =>
            setForm({ ...form, categoryId: changeEvent.target.value })
          }
          disabled={pending}
          required
        >
          {activeCategories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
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
        disabled={pending}
        maxLength={500}
      />
      <Textarea
        label="Описание"
        value={form.description}
        onChange={(changeEvent) =>
          setForm({ ...form, description: changeEvent.target.value })
        }
        disabled={pending}
        maxLength={4000}
        rows={3}
      />
      <Textarea
        label="Критерии определения результата"
        value={form.criteria}
        onChange={(changeEvent) =>
          setForm({ ...form, criteria: changeEvent.target.value })
        }
        disabled={pending}
        maxLength={4000}
        rows={3}
      />
      <TextField
        label="Источник проверки"
        value={form.verificationSource}
        onChange={(changeEvent) =>
          setForm({ ...form, verificationSource: changeEvent.target.value })
        }
        disabled={pending}
        maxLength={1000}
      />
      <TextField
        label={`Приём прогнозов до (${timeZoneLabel()})`}
        disabled={pending}
        type="datetime-local"
        value={form.closesAt}
        onChange={(changeEvent) =>
          setForm({ ...form, closesAt: changeEvent.target.value })
        }
      />
      <TextField
        label={`Ожидаемый результат (${timeZoneLabel()})`}
        disabled={pending}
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
        <Button disabled={pending || dirty} onClick={onPublish}>
          Опубликовать
        </Button>
        <Button variant="secondary" disabled={pending} onClick={onRemove}>
          Удалить черновик
        </Button>
      </div>
      {dirty && (
        <p>
          Перед публикацией сохраните правки и завершите редактирование исходов.
        </p>
      )}
    </form>
  );
}
