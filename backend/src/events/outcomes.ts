import { Prisma } from '../../generated/prisma/client.js';
import type { OutcomeModel } from '../../generated/prisma/models.js';
import type { Actor } from '../auth/sessions.js';
import { normalizeName } from '../categories/service.js';
import { HttpError } from '../http/errors.js';
import type { EventAudit, EventWithOutcomes } from './drafts.js';
import type { OutcomeInput } from './validation.js';

const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);

export function outcomeSnapshot(outcome: OutcomeModel) {
  return {
    id: outcome.id,
    eventId: outcome.eventId,
    name: outcome.name,
    position: outcome.position,
  };
}

function outcomeName(value: string | undefined) {
  const name = normalizeName(value ?? '');
  if (!name) throw invalid('Укажите название исхода (до 200 символов).');
  return {
    name,
    normalizedName: name.toLowerCase(),
  };
}

function duplicateOutcome(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  )
    throw conflict('Такой исход уже существует.');
  throw error;
}

async function setOutcomeOrder(
  db: Prisma.TransactionClient,
  eventId: number,
  order: OutcomeModel[],
) {
  const changes = order.flatMap((outcome, index) =>
    outcome.position === index + 1
      ? []
      : [{ id: outcome.id, position: index + 1 }],
  );
  if (!changes.length) return;

  // Shift only changed rows above the existing range before assigning final positions.
  const offset = order.reduce(
    (max, outcome) => Math.max(max, outcome.position),
    0,
  );
  await db.outcome.updateMany({
    where: { eventId, id: { in: changes.map(({ id }) => id) } },
    data: { position: { increment: offset } },
  });
  const values = changes.map(
    ({ id, position }) => Prisma.sql`(${id}::integer, ${position}::integer)`,
  );
  await db.$executeRaw`
    UPDATE app.outcomes AS outcome
    SET position = changed.position
    FROM (VALUES ${Prisma.join(values)}) AS changed(id, position)
    WHERE outcome.id = changed.id AND outcome.event_id = ${eventId}`;
}

export function createOutcomesService(
  db: Prisma.TransactionClient,
  draftEvent: (actor: Actor, id: number) => Promise<EventWithOutcomes>,
  audit: EventAudit,
) {
  return {
    addOutcome: async (
      actor: Actor,
      eventId: number,
      input: { name: string },
    ) => {
      const event = await draftEvent(actor, eventId);
      const { name, normalizedName } = outcomeName(input.name);
      const created = await db.outcome
        .create({
          data: {
            eventId,
            name,
            normalizedName,
            position: event.outcomes.length + 1,
          },
        })
        .catch(duplicateOutcome);
      await db.event.update({
        where: { id: eventId },
        data: { updatedAt: new Date() },
      });
      await audit({
        actor,
        action: 'outcome.created',
        targetType: 'outcome',
        targetId: created.id,
        categoryId: event.categoryId,
        before: Prisma.DbNull,
        after: {
          ...outcomeSnapshot(created),
          authorId: event.authorId,
        },
      });
      return created;
    },

    updateOutcome: async (
      actor: Actor,
      outcomeId: number,
      input: OutcomeInput,
    ) => {
      const probe = await db.outcome.findUnique({
        where: { id: outcomeId },
        select: { eventId: true },
      });
      if (!probe) throw new HttpError(404, 'NOT_FOUND', 'Исход не найден.');
      const event = await draftEvent(actor, probe.eventId);
      const current = event.outcomes.find(
        (outcome) => outcome.id === outcomeId,
      );
      if (!current) throw new HttpError(404, 'NOT_FOUND', 'Исход не найден.');
      const name = input.name === undefined ? null : outcomeName(input.name);
      const position = input.position ?? current.position;
      if (
        !Number.isInteger(position) ||
        position < 1 ||
        position > event.outcomes.length
      )
        throw invalid('Некорректная позиция исхода.');
      if (name === null && position === current.position) return current;

      try {
        if (position !== current.position) {
          const order = event.outcomes.filter(
            (outcome) => outcome.id !== outcomeId,
          );
          order.splice(position - 1, 0, current);
          await setOutcomeOrder(db, event.id, order);
        }
        if (name)
          await db.outcome.update({
            where: { id: outcomeId },
            data: { name: name.name, normalizedName: name.normalizedName },
          });
      } catch (error) {
        duplicateOutcome(error);
      }
      await db.event.update({
        where: { id: event.id },
        data: { updatedAt: new Date() },
      });
      const updated = await db.outcome.findUniqueOrThrow({
        where: { id: outcomeId },
      });
      await audit({
        actor,
        action: 'outcome.updated',
        targetType: 'outcome',
        targetId: outcomeId,
        categoryId: event.categoryId,
        before: { ...outcomeSnapshot(current), authorId: event.authorId },
        after: { ...outcomeSnapshot(updated), authorId: event.authorId },
      });
      return updated;
    },

    deleteOutcome: async (actor: Actor, outcomeId: number) => {
      const probe = await db.outcome.findUnique({
        where: { id: outcomeId },
        select: { eventId: true },
      });
      if (!probe) throw new HttpError(404, 'NOT_FOUND', 'Исход не найден.');
      const event = await draftEvent(actor, probe.eventId);
      const current = event.outcomes.find(
        (outcome) => outcome.id === outcomeId,
      );
      if (!current) throw new HttpError(404, 'NOT_FOUND', 'Исход не найден.');
      const remaining = event.outcomes.filter(
        (outcome) => outcome.id !== outcomeId,
      );
      await db.outcome.delete({ where: { id: outcomeId } });
      await setOutcomeOrder(db, event.id, remaining);
      await db.event.update({
        where: { id: event.id },
        data: { updatedAt: new Date() },
      });
      await audit({
        actor,
        action: 'outcome.deleted',
        targetType: 'outcome',
        targetId: outcomeId,
        categoryId: event.categoryId,
        before: { ...outcomeSnapshot(current), authorId: event.authorId },
        after: Prisma.DbNull,
      });
    },
  };
}
