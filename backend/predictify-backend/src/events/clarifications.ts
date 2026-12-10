import type { Actor } from '../access/access.js';
import type { AuditStore } from '../audit/store.js';
import { HttpError } from '../http/errors.js';
import type { ClarificationInput } from './clarification-input.js';
import type { EventRecord } from './model.js';
import type { EventsStore } from './store.js';

/**
 * Category assignment checks belong to #8. Until it lands, the event author
 * and administrators may amend a published event, matching the draft rules.
 */
function canManage(actor: Actor, event: EventRecord): boolean {
  return actor.role === 'admin' || event.authorId === actor.userId;
}

function requirePublished(event: EventRecord): void {
  if (event.status === 'draft') {
    throw new HttpError(
      409,
      'EVENT_NOT_PUBLISHED',
      'Only published events can be amended',
    );
  }
}

export function createClarificationsService(dependencies: {
  events: EventsStore;
  audit: AuditStore;
  now?: () => Date;
}) {
  const now = dependencies.now ?? (() => new Date());

  function find(actor: Actor, eventId: string): EventRecord {
    const event = dependencies.events.find(eventId);
    if (!event || !canManage(actor, event)) {
      throw new HttpError(404, 'EVENT_NOT_FOUND', 'Event not found');
    }
    requirePublished(event);
    return event;
  }

  function save(
    actor: Actor,
    event: EventRecord,
    changes: Partial<EventRecord>,
    audit: {
      action: string;
      reason: string;
      beforeValues: unknown;
      afterValues: unknown;
    },
  ): void {
    const at = now();
    const next: EventRecord = { ...event, ...changes, updatedAt: at };
    dependencies.events.replace(next);
    dependencies.audit.append({
      action: audit.action,
      actorId: actor.userId,
      objectType: 'event',
      objectId: event.id,
      categoryId: event.categoryId,
      reason: audit.reason,
      beforeValues: audit.beforeValues,
      afterValues: audit.afterValues,
    });
  }

  return {
    amend(actor: Actor, eventId: string, input: ClarificationInput): string {
      const event = find(actor, eventId);

      if (input.kind === 'expectedResultAt') {
        if (event.status !== 'open' && event.status !== 'awaiting_result') {
          throw new HttpError(
            409,
            'EVENT_NOT_OPEN',
            'The expected result can only move while the event is open or awaiting a result',
          );
        }
        const at = now();
        if (input.value.getTime() <= at.getTime()) {
          throw new HttpError(
            400,
            'INVALID_INPUT',
            'expectedResultAt must be in the future',
          );
        }
        if (
          event.predictionsCloseAt !== null &&
          input.value.getTime() < event.predictionsCloseAt.getTime()
        ) {
          throw new HttpError(
            400,
            'INVALID_INPUT',
            'expectedResultAt must not be earlier than the predictions deadline',
          );
        }
        save(
          actor,
          event,
          { expectedResultAt: input.value },
          {
            action: 'event.expected_result_rescheduled',
            reason: input.reason,
            beforeValues: {
              expectedResultAt: event.expectedResultAt?.toISOString() ?? null,
            },
            afterValues: { expectedResultAt: input.value.toISOString() },
          },
        );
        return event.id;
      }

      if (input.kind === 'question') {
        save(
          actor,
          event,
          { question: input.value },
          {
            action: 'event.question_corrected',
            reason: input.reason,
            beforeValues: { question: event.question },
            afterValues: { question: input.value },
          },
        );
        return event.id;
      }

      save(
        actor,
        event,
        { clarification: input.value },
        {
          action: 'event.clarification_updated',
          reason: input.reason,
          beforeValues: { clarification: event.clarification },
          afterValues: { clarification: input.value },
        },
      );
      return event.id;
    },

    setImage(
      actor: Actor,
      eventId: string,
      imageUrl: string,
      reason: string,
    ): string {
      const event = find(actor, eventId);
      save(
        actor,
        event,
        { imageUrl },
        {
          action: 'event.image_updated',
          reason,
          beforeValues: { imageUrl: event.imageUrl },
          afterValues: { imageUrl },
        },
      );
      return imageUrl;
    },

    removeImage(actor: Actor, eventId: string, reason: string): null {
      const event = find(actor, eventId);
      if (event.imageUrl === null) {
        throw new HttpError(
          409,
          'IMAGE_NOT_SET',
          'The event has no image to remove',
        );
      }
      save(
        actor,
        event,
        { imageUrl: null },
        {
          action: 'event.image_removed',
          reason,
          beforeValues: { imageUrl: event.imageUrl },
          afterValues: { imageUrl: null },
        },
      );
      return null;
    },
  };
}

export type ClarificationsService = ReturnType<
  typeof createClarificationsService
>;
