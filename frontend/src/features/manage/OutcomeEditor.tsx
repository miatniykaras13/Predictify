import { Button, TextField } from '../../shared/ui';
import {
  addOutcome,
  deleteOutcome,
  patchOutcome,
  type OutcomeRef,
} from './api';

type Props = {
  eventId: number;
  outcomes: OutcomeRef[];
  draft: boolean;
  pending: boolean;
  edits: Record<number, string | undefined>;
  onEdit: (id: number, value: string | undefined) => void;
  outcomeName: string;
  setOutcomeName: (value: string) => void;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
};

export function OutcomeEditor({
  eventId,
  outcomes,
  draft,
  pending,
  edits,
  onEdit,
  outcomeName,
  setOutcomeName,
  run,
}: Props) {
  return (
    <section className="editor-section">
      <h2>Исходы</h2>
      {draft ? (
        <>
          <ul className="outcome-list">
            {outcomes.map((outcome, index) => {
              const value = edits[outcome.id] ?? outcome.name;
              const changed = value.trim() !== outcome.name;
              return (
                <li className="outcome-card" key={outcome.id}>
                  <TextField
                    label={`Исход ${outcome.position}`}
                    value={value}
                    onChange={(changeEvent) =>
                      onEdit(outcome.id, changeEvent.target.value)
                    }
                    disabled={pending}
                    maxLength={200}
                  />
                  <div className="category-item__actions">
                    <Button
                      variant="secondary"
                      disabled={pending || !changed || !value.trim()}
                      onClick={async () => {
                        if (
                          await run(() =>
                            patchOutcome(outcome.id, { name: value.trim() }),
                          )
                        )
                          onEdit(outcome.id, undefined);
                      }}
                    >
                      Сохранить
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={pending || index === 0}
                      aria-label={`Поднять исход ${outcome.position}`}
                      onClick={() =>
                        void run(() =>
                          patchOutcome(outcome.id, {
                            position: outcome.position - 1,
                          }),
                        )
                      }
                    >
                      <span aria-hidden="true">↑</span>
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={pending || index === outcomes.length - 1}
                      aria-label={`Опустить исход ${outcome.position}`}
                      onClick={() =>
                        void run(() =>
                          patchOutcome(outcome.id, {
                            position: outcome.position + 1,
                          }),
                        )
                      }
                    >
                      <span aria-hidden="true">↓</span>
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={pending}
                      onClick={() => void run(() => deleteOutcome(outcome.id))}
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
                (await run(() => addOutcome(eventId, outcomeName.trim())))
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
              disabled={pending}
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
          {outcomes.map((outcome) => (
            <li className="outcome-card" key={outcome.id}>
              <span>{outcome.name}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
