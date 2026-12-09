import type { AuditStore } from '../audit/store.js';
import type { Actor } from '../access/access.js';
import type { CategoriesService } from '../categories/service.js';
import { HttpError } from '../http/errors.js';
import {
  outcomeLabelKey,
  type Draft,
  type EventRecord,
  type EventOutcomeRecord,
} from './model.js';
import type { EventsStore } from './store.js';
import type { DraftFields } from './draft-input.js';

function toDraft(event: EventRecord): Draft {
  return {
    id: event.id,
    categoryId: event.categoryId,
    authorId: event.authorId,
    status: 'draft',
    question: event.question,
    clarification: event.clarification,
    predictionsCloseAt: event.predictionsCloseAt
      ? event.predictionsCloseAt.toISOString()
      : null,
    expectedResultAt: event.expectedResultAt
      ? event.expectedResultAt.toISOString()
      : null,
    resolutionCriteria: event.resolutionCriteria,
    resolutionSource: event.resolutionSource,
    outcomes: event.outcomes.map((outcome) => ({
      id: outcome.id,
      label: outcome.label,
    })),
    imageUrl: event.imageUrl,
    updatedAt: event.updatedAt.toISOString(),
  };
}

function notReady(message: string): never {
  throw new HttpError(400, 'DRAFT_NOT_READY', message);
}

export function createDraftsService(dependencies: {
  events: EventsStore;
  categories: CategoriesService;
  audit: AuditStore;
  now?: () => Date;
}) {
  const now = dependencies.now ?? (() => new Date());

  function canAccess(actor: Actor, event: EventRecord): boolean {
    return actor.role === 'admin' || event.authorId === actor.userId;
  }

  function hidden(): never {
    throw new HttpError(404, 'DRAFT_NOT_FOUND', 'Draft not found');
  }

  function findDraft(actor: Actor, id: string): EventRecord {
    const event = dependencies.events.find(id);
    if (!event || !canAccess(actor, event) || event.status !== 'draft') {
      hidden();
    }
    return event;
  }

  function requireActiveCategory(categoryId: string) {
    const category = dependencies.categories.find(categoryId);
    if (!category) {
      throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    }
    if (category.archived) {
      throw new HttpError(
        409,
        'CATEGORY_ARCHIVED',
        'Archived categories cannot receive events',
      );
    }
    return category;
  }

  function replaceOutcomes(
    outcomes: { label: string }[],
  ): EventOutcomeRecord[] {
    const seen = new Set<string>();
    return outcomes.map((outcome, index) => {
      const key = outcomeLabelKey(outcome.label);
      if (seen.has(key)) {
        throw new HttpError(
          400,
          'DUPLICATE_OUTCOME',
          'Outcome labels must be unique',
        );
      }
      seen.add(key);
      return { id: String(index + 1), label: outcome.label };
    });
  }

  return {
    list(actor: Actor): Draft[] {
      return dependencies.events
        .list()
        .filter(
          (event) =>
            event.status === 'draft' &&
            (actor.role === 'admin' || event.authorId === actor.userId),
        )
        .sort((left, right) => {
          const time = right.updatedAt.getTime() - left.updatedAt.getTime();
          if (time !== 0) return time;
          const a = BigInt(left.id);
          const b = BigInt(right.id);
          return a < b ? 1 : a > b ? -1 : 0;
        })
        .map(toDraft);
    },

    get(actor: Actor, id: string): Draft {
      return toDraft(findDraft(actor, id));
    },

    create(actor: Actor, input: DraftFields & { categoryId: string }): Draft {
      const category = requireActiveCategory(input.categoryId);
      const at = now();
      const event: EventRecord = {
        id: dependencies.events.nextId(),
        categoryId: category.id,
        authorId: actor.userId,
        status: 'draft',
        question: input.question ?? null,
        clarification: input.clarification ?? null,
        predictionsCloseAt: input.predictionsCloseAt ?? null,
        expectedResultAt: input.expectedResultAt ?? null,
        resolutionCriteria: input.resolutionCriteria ?? null,
        resolutionSource: input.resolutionSource ?? null,
        imageUrl: input.imageUrl ?? null,
        createdAt: at,
        updatedAt: at,
        publishedAt: null,
        closedAt: null,
        outcomes: replaceOutcomes(input.outcomes ?? []),
        result: null,
      };
      dependencies.events.insert(event);
      return toDraft(event);
    },

    update(actor: Actor, id: string, changes: DraftFields): Draft {
      const current = findDraft(actor, id);
      if (changes.categoryId !== undefined) {
        requireActiveCategory(changes.categoryId);
      }

      const next: EventRecord = { ...current, updatedAt: now() };
      if (changes.categoryId !== undefined)
        next.categoryId = changes.categoryId;
      if (changes.question !== undefined) next.question = changes.question;
      if (changes.clarification !== undefined) {
        next.clarification = changes.clarification;
      }
      if (changes.predictionsCloseAt !== undefined) {
        next.predictionsCloseAt = changes.predictionsCloseAt;
      }
      if (changes.expectedResultAt !== undefined) {
        next.expectedResultAt = changes.expectedResultAt;
      }
      if (changes.resolutionCriteria !== undefined) {
        next.resolutionCriteria = changes.resolutionCriteria;
      }
      if (changes.resolutionSource !== undefined) {
        next.resolutionSource = changes.resolutionSource;
      }
      if (changes.imageUrl !== undefined) next.imageUrl = changes.imageUrl;
      if (changes.outcomes !== undefined) {
        next.outcomes = replaceOutcomes(changes.outcomes);
      }

      dependencies.events.replace(next);
      return toDraft(next);
    },

    remove(actor: Actor, id: string): void {
      findDraft(actor, id);
      dependencies.events.remove(id);
    },

    publish(actor: Actor, id: string): string {
      const event = dependencies.events.find(id);
      if (!event || !canAccess(actor, event)) hidden();
      if (event.status !== 'draft') {
        throw new HttpError(
          409,
          'DRAFT_ALREADY_PUBLISHED',
          'Event is not a draft',
        );
      }

      const category = requireActiveCategory(event.categoryId);
      if (!event.question) notReady('Question is required');
      if (event.outcomes.length < 2) {
        notReady('At least two outcomes are required');
      }
      const labels = new Set(
        event.outcomes.map((outcome) => outcomeLabelKey(outcome.label)),
      );
      if (labels.size !== event.outcomes.length) {
        notReady('Outcome labels must be unique');
      }
      if (!event.predictionsCloseAt) {
        notReady('Predictions deadline is required');
      }
      const at = now();
      if (event.predictionsCloseAt.getTime() <= at.getTime()) {
        notReady('Predictions deadline must be in the future');
      }
      if (!event.expectedResultAt) {
        notReady('Expected result time is required');
      }
      if (
        event.expectedResultAt.getTime() < event.predictionsCloseAt.getTime()
      ) {
        notReady('Expected result must not be earlier than the deadline');
      }
      if (!event.resolutionCriteria) {
        notReady('Resolution criteria are required');
      }
      if (!event.resolutionSource) {
        notReady('Resolution source is required');
      }

      const published: EventRecord = {
        ...event,
        status: 'open',
        publishedAt: at,
        updatedAt: at,
        closedAt: null,
      };
      dependencies.events.replace(published);
      dependencies.audit.append({
        action: 'event.published',
        actorId: actor.userId,
        objectType: 'event',
        objectId: event.id,
        categoryId: category.id,
        reason: null,
        beforeValues: { status: 'draft' },
        afterValues: {
          status: published.status,
          publishedAt: at.toISOString(),
          question: event.question,
        },
      });
      return event.id;
    },
  };
}

export type DraftsService = ReturnType<typeof createDraftsService>;
