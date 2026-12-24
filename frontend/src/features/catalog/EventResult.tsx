import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../../shared/api/apiRequest';
import { Button, Modal, Textarea, TextField } from '../../shared/ui';
import { describeManageError } from '../manage/api';
import { updateResult, type EventDetails, type ResultAction } from './api';
import { formatDateTime, timeZoneLabel } from './format';

const actions = {
  confirm: {
    label: 'Подтвердить результат',
    description: 'После подтверждения начнётся расчёт очков.',
  },
  correct: {
    label: 'Исправить исход',
    description:
      'До завершения пересчёта очки за событие будут исключены из баланса, рейтинга и точности.',
  },
  edit: {
    label: 'Изменить объяснение или источник',
    description:
      'Изменения будут видны в карточке. Начисленные очки сохранятся.',
  },
  cancel: {
    label: 'Отменить событие',
    description:
      'Прогнозы сохранятся. Событие будет исключено из баланса, рейтинга и точности.',
  },
} satisfies Record<ResultAction, { label: string; description: string }>;

export function EventResult({
  event,
  canManage,
  isAdmin,
  onSaved,
  onConflict,
}: {
  event: EventDetails;
  canManage: boolean;
  isAdmin: boolean;
  onSaved: (event: EventDetails) => void;
  onConflict: (message: string) => void;
}) {
  const [action, setAction] = useState<ResultAction | null>(null);
  const { result, status } = event;
  const available: ResultAction[] = [];
  if (
    canManage &&
    status === 'open' &&
    event.closesAt &&
    Date.parse(event.closesAt) > Date.now()
  )
    available.push('cancel');
  if (canManage && status === 'awaiting_result')
    available.push('confirm', 'cancel');
  if (isAdmin && status === 'completed')
    available.push('correct', 'edit', 'cancel');
  if (!result && !available.length) return null;

  const winningOutcome = event.outcomes.find(
    ({ id }) => id === result?.outcomeId,
  );
  return (
    <section>
      <h2>{status === 'cancelled' ? 'Событие отменено' : 'Результат'}</h2>
      {winningOutcome && <p>Подтверждённый исход — {winningOutcome.name}</p>}
      {result?.explanation && <p>{result.explanation}</p>}
      {result?.source && <p>Источник — {result.source}</p>}
      {result?.reason && <p>Причина — {result.reason}</p>}
      {(result?.cancelledAt || result?.confirmedAt) && (
        <p>
          {status === 'cancelled' ? 'Отменено' : 'Подтверждено'}{' '}
          {formatDateTime(result.cancelledAt ?? result.confirmedAt)} (
          {timeZoneLabel()})
        </p>
      )}
      {status === 'calculating' && <p role="status">Очки рассчитываются</p>}
      {available.map((item) => (
        <Button key={item} variant="secondary" onClick={() => setAction(item)}>
          {actions[item].label}
        </Button>
      ))}
      {action && available.includes(action) && (
        <ResultForm
          key={action}
          action={action}
          event={event}
          onClose={() => setAction(null)}
          onSaved={(updated) => {
            setAction(null);
            onSaved(updated);
          }}
          onConflict={(message) => {
            setAction(null);
            onConflict(message);
          }}
        />
      )}
    </section>
  );
}

function ResultForm({
  action,
  event,
  onClose,
  onSaved,
  onConflict,
}: {
  action: ResultAction;
  event: EventDetails;
  onClose: () => void;
  onSaved: (event: EventDetails) => void;
  onConflict: (message: string) => void;
}) {
  const outcomeFieldId = useId();
  const [outcomeId, setOutcomeId] = useState('');
  const [explanation, setExplanation] = useState(
    event.result?.explanation ?? '',
  );
  const [source, setSource] = useState(event.result?.source ?? '');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectsOutcome = action === 'confirm' || action === 'correct';
  const selected = event.outcomes.find(({ id }) => String(id) === outcomeId);
  const canSubmit =
    (!selectsOutcome || selected) &&
    (action === 'cancel' || (explanation.trim() && source.trim())) &&
    (action === 'confirm' || reason.trim()) &&
    (action !== 'edit' ||
      explanation.trim() !== event.result?.explanation ||
      source.trim() !== event.result?.source);

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!canSubmit || saving) return;
    setSaving(true);
    setError('');
    try {
      onSaved(
        await updateResult(event, action, {
          outcomeId: selected?.id,
          explanation: action !== 'cancel' ? explanation.trim() : undefined,
          source: action !== 'cancel' ? source.trim() : undefined,
          reason: action !== 'confirm' ? reason.trim() : undefined,
        }),
      );
    } catch (cause) {
      const message = describeManageError(cause);
      if (cause instanceof ApiError && cause.status === 409)
        onConflict(message);
      else setError(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      title={actions[action].label}
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <p>{actions[action].description}</p>
      <form onSubmit={submit}>
        {selectsOutcome && (
          <div className="field">
            <label htmlFor={outcomeFieldId}>Исход</label>
            <select
              id={outcomeFieldId}
              required
              value={outcomeId}
              onChange={(e) => setOutcomeId(e.target.value)}
            >
              <option value="">Выберите исход</option>
              {event.outcomes
                .filter(({ id }) => id !== event.result?.outcomeId)
                .map(({ id, name }) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
            </select>
          </div>
        )}
        {action !== 'cancel' && (
          <>
            <Textarea
              label="Объяснение"
              required
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
            />
            <TextField
              label="Источник (название или ссылка)"
              required
              value={source}
              onChange={(e) => setSource(e.target.value)}
            />
          </>
        )}
        {action !== 'confirm' && (
          <Textarea
            label="Причина (будет видна в карточке)"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
        {selected && <p>Выбранный исход — {selected.name}</p>}
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={!canSubmit || saving}>
          {saving ? 'Сохраняем…' : actions[action].label}
        </Button>
      </form>
    </Modal>
  );
}
