import { Prisma } from '../../generated/prisma/client.js';
import type {
  EventModel,
  OutcomeModel,
} from '../../generated/prisma/models.js';
import { requireCategoryAccess } from '../access.js';
import type { Actor } from '../auth/sessions.js';
import { normalizeName } from '../categories/service.js';
import { HttpError } from '../http/errors.js';

export type DraftInput = {
  categoryId?: number;
  question?: string | null;
  description?: string | null;
  closesAt?: string | null;
  expectedResultAt?: string | null;
  criteria?: string | null;
  verificationSource?: string | null;
};
export type OutcomeInput = { name?: string; position?: number };
export type PublishedTextInput = {
  question?: string | null;
  description?: string | null;
};

const LIMITS = {
  question: 500,
  description: 4000,
  criteria: 4000,
  verificationSource: 1000,
} as const;

const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
const notFound = (message = 'Событие не найдено.') =>
  new HttpError(404, 'NOT_FOUND', message);

const iso = (value: Date | null) => value?.toISOString() ?? null;

function outcomeSnapshot(outcome: OutcomeModel) {
  return {
    id: outcome.id,
    eventId: outcome.eventId,
    name: outcome.name,
    position: outcome.position,
  };
}

function eventSnapshot(event: EventModel, outcomes?: OutcomeModel[]) {
  return {
    authorId: event.authorId,
    categoryId: event.categoryId,
    status: event.status,
    question: event.question,
    description: event.description,
    criteria: event.criteria,
    verificationSource: event.verificationSource,
    closesAt: iso(event.closesAt),
    expectedResultAt: iso(event.expectedResultAt),
    imageKey: event.imageKey,
    ...(outcomes ? { outcomes: outcomes.map(outcomeSnapshot) } : {}),
  };
}

function optionalText(value: string | null | undefined, max: number) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const clean = value.trim();
  if (clean.length > max) throw invalid('Текст слишком длинный.');
  return clean || null;
}

function optionalDate(value: string | null | undefined) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()))
    throw invalid('Некорректный формат даты.');
  return parsed;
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

async function lockCategories(db: Prisma.TransactionClient, ids: number[]) {
  const unique = [...new Set(ids)].sort((a, b) => a - b);
  return db.$queryRaw<{ id: number }[]>`
    SELECT id FROM app.categories
    WHERE id IN (${Prisma.join(unique)})
    ORDER BY id
    FOR SHARE`;
}

async function lockEvent(db: Prisma.TransactionClient, id: number) {
  const locked = await db.$queryRaw<{ id: number }[]>`
    SELECT id FROM app.events WHERE id = ${id} FOR UPDATE`;
  if (!locked.length) return null;
  return db.event.findUnique({
    where: { id },
    include: { outcomes: { orderBy: { position: 'asc' } } },
  });
}

type EventWithOutcomes = EventModel & { outcomes: OutcomeModel[] };

type EventAccess = Pick<EventModel, 'authorId' | 'categoryId'>;

function requireDraftAccess(actor: Actor, event: EventAccess) {
  requireCategoryAccess(actor, event.categoryId);
  if (actor.role !== 'admin' && event.authorId !== actor.userId)
    throw new HttpError(
      403,
      'FORBIDDEN',
      'Черновик доступен только автору или администратору.',
    );
}

function requireImageAccess(
  actor: Actor,
  event: EventAccess & Pick<EventModel, 'status'>,
) {
  if (event.status === 'draft') requireDraftAccess(actor, event);
  else requireCategoryAccess(actor, event.categoryId);
}

function imageSnapshot(event: EventModel) {
  return {
    imageKey: event.imageKey,
    status: event.status,
    authorId: event.authorId,
  };
}

export function createEventsService(db: Prisma.TransactionClient) {
  async function lockActiveCategory(categoryId: number) {
    await lockCategories(db, [categoryId]);
    const category = await db.category.findUnique({
      where: { id: categoryId },
    });
    if (!category)
      throw new HttpError(404, 'NOT_FOUND', 'Категория не найдена.');
    if (category.archivedAt !== null)
      throw conflict('Категория находится в архиве.');
    return category;
  }

  async function audit(data: {
    actor: Actor;
    action: string;
    targetType: string;
    targetId: number;
    categoryId: number;
    before: Prisma.InputJsonValue | typeof Prisma.DbNull;
    after: Prisma.InputJsonValue | typeof Prisma.DbNull;
  }) {
    await db.auditLog.create({
      data: {
        actorUserId: data.actor.userId,
        action: data.action,
        targetType: data.targetType,
        targetId: data.targetId,
        categoryId: data.categoryId,
        before: data.before,
        after: data.after,
      },
    });
  }

  async function draftEvent(
    actor: Actor,
    id: number,
  ): Promise<EventWithOutcomes> {
    const event = await lockEvent(db, id);
    if (!event) throw notFound();
    requireDraftOrConflict(actor, event);
    return event;
  }

  function requireDraftOrConflict(actor: Actor, event: EventModel) {
    if (event.status !== 'draft') {
      requireCategoryAccess(actor, event.categoryId);
      throw conflict('Событие уже опубликовано.');
    }
    requireDraftAccess(actor, event);
  }

  return {
    createDraft: async (actor: Actor, input: DraftInput) => {
      if (input.categoryId === undefined) throw invalid('Укажите категорию.');
      requireCategoryAccess(actor, input.categoryId);
      await lockActiveCategory(input.categoryId);

      const closesAt = optionalDate(input.closesAt);
      const expectedResultAt = optionalDate(input.expectedResultAt);
      if (closesAt && expectedResultAt && closesAt > expectedResultAt)
        throw invalid(
          'Срок приёма не может быть позже ожидаемой даты результата.',
        );

      const now = new Date();
      const event = await db.event.create({
        data: {
          authorId: actor.userId,
          categoryId: input.categoryId,
          status: 'draft',
          question: optionalText(input.question, LIMITS.question),
          description: optionalText(input.description, LIMITS.description),
          criteria: optionalText(input.criteria, LIMITS.criteria),
          verificationSource: optionalText(
            input.verificationSource,
            LIMITS.verificationSource,
          ),
          closesAt,
          expectedResultAt,
          createdAt: now,
          updatedAt: now,
        },
      });
      await audit({
        actor,
        action: 'draft.created',
        targetType: 'event',
        targetId: event.id,
        categoryId: event.categoryId,
        before: Prisma.DbNull,
        after: eventSnapshot(event, []),
      });
      return event;
    },

    updateDraft: async (actor: Actor, id: number, input: DraftInput) => {
      const probe = await db.event.findUnique({
        where: { id },
        select: { categoryId: true },
      });
      if (!probe) throw notFound();
      const targetCategoryId = input.categoryId ?? probe.categoryId;
      if (input.categoryId !== undefined)
        requireCategoryAccess(actor, input.categoryId);
      await lockCategories(db, [probe.categoryId, targetCategoryId]);

      const event = await lockEvent(db, id);
      if (!event) throw notFound();
      requireDraftOrConflict(actor, event);
      if (event.categoryId !== probe.categoryId) {
        requireCategoryAccess(actor, event.categoryId);
        await lockCategories(db, [event.categoryId]);
      }
      if (targetCategoryId !== event.categoryId) {
        requireCategoryAccess(actor, targetCategoryId);
        await lockActiveCategory(targetCategoryId);
      }

      const closesAt =
        input.closesAt === undefined
          ? event.closesAt
          : optionalDate(input.closesAt);
      const expectedResultAt =
        input.expectedResultAt === undefined
          ? event.expectedResultAt
          : optionalDate(input.expectedResultAt);
      if (closesAt && expectedResultAt && closesAt > expectedResultAt)
        throw invalid(
          'Срок приёма не может быть позже ожидаемой даты результата.',
        );

      const question = optionalText(input.question, LIMITS.question);
      const description = optionalText(input.description, LIMITS.description);
      const criteria = optionalText(input.criteria, LIMITS.criteria);
      const verificationSource = optionalText(
        input.verificationSource,
        LIMITS.verificationSource,
      );
      const updated = await db.event.update({
        where: { id },
        data: {
          ...(input.categoryId === undefined
            ? {}
            : { categoryId: targetCategoryId }),
          ...(question === undefined ? {} : { question }),
          ...(description === undefined ? {} : { description }),
          ...(criteria === undefined ? {} : { criteria }),
          ...(verificationSource === undefined ? {} : { verificationSource }),
          closesAt,
          expectedResultAt,
          updatedAt: new Date(),
        },
        include: { outcomes: { orderBy: { position: 'asc' } } },
      });
      if (
        JSON.stringify(eventSnapshot(event, event.outcomes)) !==
        JSON.stringify(eventSnapshot(updated, updated.outcomes))
      )
        await audit({
          actor,
          action: 'draft.updated',
          targetType: 'event',
          targetId: id,
          categoryId: updated.categoryId,
          before: eventSnapshot(event, event.outcomes),
          after: eventSnapshot(updated, updated.outcomes),
        });
      return updated;
    },

    deleteDraft: async (actor: Actor, id: number) => {
      const event = await draftEvent(actor, id);
      await db.event.delete({ where: { id } });
      await audit({
        actor,
        action: 'draft.deleted',
        targetType: 'event',
        targetId: id,
        categoryId: event.categoryId,
        before: eventSnapshot(event, event.outcomes),
        after: Prisma.DbNull,
      });
      return event;
    },

    publish: async (actor: Actor, id: number) => {
      const probe = await db.event.findUnique({
        where: { id },
        select: { categoryId: true },
      });
      if (!probe) throw notFound();
      await lockCategories(db, [probe.categoryId]);

      const event = await lockEvent(db, id);
      if (!event) throw notFound();
      if (event.categoryId !== probe.categoryId)
        await lockCategories(db, [event.categoryId]);
      requireDraftOrConflict(actor, event);
      const category = await db.category.findUnique({
        where: { id: event.categoryId },
      });
      if (!category)
        throw new HttpError(404, 'NOT_FOUND', 'Категория не найдена.');
      if (category.archivedAt !== null)
        throw conflict('Категория события находится в архиве.');

      const question = optionalText(event.question, LIMITS.question);
      const criteria = optionalText(event.criteria, LIMITS.criteria);
      const verificationSource = optionalText(
        event.verificationSource,
        LIMITS.verificationSource,
      );
      if (!question || !criteria || !verificationSource)
        throw invalid(
          'Для публикации нужны вопрос, критерии и источник проверки.',
        );
      if (!event.closesAt || !event.expectedResultAt)
        throw invalid('Укажите срок приёма и ожидаемую дату результата.');
      const [clock] = await db.$queryRaw<[{ now: Date }]>`
        SELECT clock_timestamp() AS now`;
      const now = clock.now;
      if (!(now < event.closesAt && event.closesAt <= event.expectedResultAt))
        throw invalid(
          'Срок приёма должен быть в будущем и не позже даты результата.',
        );
      if (event.outcomes.length < 2)
        throw invalid('Для публикации нужно минимум два исхода.');

      const updated = await db.event.update({
        where: { id },
        data: {
          status: 'open',
          question,
          criteria,
          verificationSource,
          publishedAt: now,
          updatedAt: now,
        },
        include: { outcomes: { orderBy: { position: 'asc' } } },
      });
      await audit({
        actor,
        action: 'event.published',
        targetType: 'event',
        targetId: id,
        categoryId: updated.categoryId,
        before: eventSnapshot(event, event.outcomes),
        after: eventSnapshot(updated, updated.outcomes),
      });
      return updated;
    },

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
          await db.outcome.updateMany({
            where: { eventId: event.id },
            data: { position: { increment: 1000 } },
          });
          for (const [index, outcome] of order.entries())
            await db.outcome.update({
              where: { id: outcome.id },
              data: {
                position: index + 1,
                ...(outcome.id === outcomeId && name
                  ? { name: name.name, normalizedName: name.normalizedName }
                  : {}),
              },
            });
        } else if (name)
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
      if (remaining.length) {
        await db.outcome.updateMany({
          where: { eventId: event.id },
          data: { position: { increment: 1000 } },
        });
        for (const [index, outcome] of remaining.entries())
          await db.outcome.update({
            where: { id: outcome.id },
            data: { position: index + 1 },
          });
      }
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

    updatePublishedText: async (
      actor: Actor,
      eventId: number,
      input: PublishedTextInput,
    ) => {
      const event = await lockEvent(db, eventId);
      if (!event) throw notFound();
      if (event.status === 'draft') {
        requireDraftAccess(actor, event);
        throw conflict('Черновик изменяется через PATCH /api/events/{id}.');
      }
      requireCategoryAccess(actor, event.categoryId);
      if (input.question === undefined && input.description === undefined)
        throw invalid('Укажите question или description.');
      let question = event.question;
      if (input.question !== undefined) {
        question = optionalText(input.question, LIMITS.question) ?? null;
        if (!question) throw invalid('Вопрос не может быть пустым.');
      }
      const description =
        input.description === undefined
          ? event.description
          : (optionalText(input.description, LIMITS.description) ?? null);
      if (question === event.question && description === event.description)
        return event;
      const updated = await db.event.update({
        where: { id: eventId },
        data: { question, description, updatedAt: new Date() },
        include: { outcomes: { orderBy: { position: 'asc' } } },
      });
      const snapshot = (row: EventModel) => ({
        authorId: row.authorId,
        status: row.status,
        question: row.question,
        description: row.description,
      });
      await audit({
        actor,
        action: 'event.updated',
        targetType: 'event',
        targetId: eventId,
        categoryId: event.categoryId,
        before: snapshot(event),
        after: snapshot(updated),
      });
      return updated;
    },

    checkImageAccess: async (actor: Actor, eventId: number) => {
      const event = await db.event.findUnique({
        where: { id: eventId },
        select: { id: true, authorId: true, categoryId: true, status: true },
      });
      if (!event) throw notFound();
      requireImageAccess(actor, event);
    },

    setImage: async (actor: Actor, eventId: number, key: string) => {
      const event = await lockEvent(db, eventId);
      if (!event) throw notFound();
      requireImageAccess(actor, event);
      const previousKey = event.imageKey;
      await db.event.update({
        where: { id: eventId },
        data: { imageKey: key, updatedAt: new Date() },
      });
      await audit({
        actor,
        action: 'event.image.updated',
        targetType: 'event',
        targetId: eventId,
        categoryId: event.categoryId,
        before: imageSnapshot(event),
        after: {
          imageKey: key,
          status: event.status,
          authorId: event.authorId,
        },
      });
      return { previousKey };
    },

    clearImage: async (actor: Actor, eventId: number) => {
      const event = await lockEvent(db, eventId);
      if (!event) throw notFound();
      requireImageAccess(actor, event);
      if (event.imageKey === null) return { previousKey: null };
      const previousKey = event.imageKey;
      await db.event.update({
        where: { id: eventId },
        data: { imageKey: null, updatedAt: new Date() },
      });
      await audit({
        actor,
        action: 'event.image.deleted',
        targetType: 'event',
        targetId: eventId,
        categoryId: event.categoryId,
        before: imageSnapshot(event),
        after: {
          imageKey: null,
          status: event.status,
          authorId: event.authorId,
        },
      });
      return { previousKey };
    },
  };
}
