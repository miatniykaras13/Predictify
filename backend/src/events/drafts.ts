import { Prisma } from '../../generated/prisma/client.js';
import type { EventModel } from '../../generated/prisma/models.js';
import { requireCategoryAccess } from '../access.js';
import type { Actor } from '../auth/sessions.js';
import { createOutcomesService, outcomeSnapshot } from './outcomes.js';
import { HttpError } from '../http/errors.js';

import {
  EVENT_LIMITS,
  type DraftInput,
  type PublishedTextInput,
} from './validation.js';

const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);
const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
const notFound = (message = 'Событие не найдено.') =>
  new HttpError(404, 'NOT_FOUND', message);

const iso = (value: Date | null) => value?.toISOString() ?? null;

function eventSnapshot(
  event: EventModel,
  outcomes?: EventWithOutcomes['outcomes'],
) {
  return {
    authorId: event.authorId,
    categoryId: event.categoryId,
    status: event.status,
    publishedAt: iso(event.publishedAt),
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

export type EventWithOutcomes = NonNullable<
  Awaited<ReturnType<typeof lockEvent>>
>;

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
  if (event.status === 'calculating')
    throw conflict('Изображение нельзя изменить во время расчёта результата.');
}

function imageSnapshot(event: EventModel) {
  return {
    imageKey: event.imageKey,
    status: event.status,
    authorId: event.authorId,
  };
}

export type EventAudit = (data: {
  actor: Actor;
  action: string;
  targetType: string;
  targetId: number;
  categoryId: number;
  before: Prisma.InputJsonValue | typeof Prisma.DbNull;
  after: Prisma.InputJsonValue | typeof Prisma.DbNull;
}) => Promise<void>;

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

  const audit: EventAudit = async (data) => {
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
  };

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
          question: optionalText(input.question, EVENT_LIMITS.question),
          description: optionalText(
            input.description,
            EVENT_LIMITS.description,
          ),
          criteria: optionalText(input.criteria, EVENT_LIMITS.criteria),
          verificationSource: optionalText(
            input.verificationSource,
            EVENT_LIMITS.verificationSource,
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
      if (event.categoryId !== probe.categoryId)
        throw conflict('Категория события изменилась. Повторите операцию.');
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

      const question = optionalText(input.question, EVENT_LIMITS.question);
      const description = optionalText(
        input.description,
        EVENT_LIMITS.description,
      );
      const criteria = optionalText(input.criteria, EVENT_LIMITS.criteria);
      const verificationSource = optionalText(
        input.verificationSource,
        EVENT_LIMITS.verificationSource,
      );
      const changes = {
        ...(input.categoryId !== undefined &&
        targetCategoryId !== event.categoryId
          ? { categoryId: targetCategoryId }
          : {}),
        ...(question !== undefined && question !== event.question
          ? { question }
          : {}),
        ...(description !== undefined && description !== event.description
          ? { description }
          : {}),
        ...(criteria !== undefined && criteria !== event.criteria
          ? { criteria }
          : {}),
        ...(verificationSource !== undefined &&
        verificationSource !== event.verificationSource
          ? { verificationSource }
          : {}),
        ...(iso(closesAt ?? null) !== iso(event.closesAt) ? { closesAt } : {}),
        ...(iso(expectedResultAt ?? null) !== iso(event.expectedResultAt)
          ? { expectedResultAt }
          : {}),
      };
      if (!Object.keys(changes).length) return event;
      const updated = await db.event.update({
        where: { id },
        data: { ...changes, updatedAt: new Date() },
        include: { outcomes: { orderBy: { position: 'asc' } } },
      });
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
      requireDraftOrConflict(actor, event);
      if (event.categoryId !== probe.categoryId)
        throw conflict('Категория события изменилась. Повторите операцию.');
      const category = await db.category.findUnique({
        where: { id: event.categoryId },
      });
      if (!category)
        throw new HttpError(404, 'NOT_FOUND', 'Категория не найдена.');
      if (category.archivedAt !== null)
        throw conflict('Категория события находится в архиве.');

      const question = optionalText(event.question, EVENT_LIMITS.question);
      const criteria = optionalText(event.criteria, EVENT_LIMITS.criteria);
      const verificationSource = optionalText(
        event.verificationSource,
        EVENT_LIMITS.verificationSource,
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

    ...createOutcomesService(db, draftEvent, audit),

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
      if (event.status === 'calculating')
        throw conflict('Текст нельзя изменить во время расчёта результата.');
      if (input.question === undefined && input.description === undefined)
        throw invalid('Укажите question или description.');
      let question = event.question;
      if (input.question !== undefined) {
        question = optionalText(input.question, EVENT_LIMITS.question) ?? null;
        if (!question) throw invalid('Вопрос не может быть пустым.');
      }
      const description =
        input.description === undefined
          ? event.description
          : (optionalText(input.description, EVENT_LIMITS.description) ?? null);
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
