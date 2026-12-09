import type { FastifyInstance } from 'fastify';
import type { AccessControl } from '../access/access.js';
import type { AuditStore } from '../audit/store.js';
import type { DraftsService } from '../events/drafts.js';
import type { EventCatalogService } from '../events/catalog.js';
import {
  readCreateDraft,
  readDraftId,
  readUpdateDraft,
} from '../events/draft-input.js';
import { readEventId } from '../events/input.js';
import type { EventsStore } from '../events/store.js';
import { HttpError } from '../http/errors.js';

type DraftParams = {
  draftId: string;
};

type EventParams = {
  eventId: string;
};

type DraftRouteDependencies = {
  access: AccessControl;
  drafts: DraftsService;
  catalog: EventCatalogService;
  audit: AuditStore;
  events: EventsStore;
};

const jsonBodyLimit = 16384;

export async function draftRoutes(
  app: FastifyInstance,
  dependencies: DraftRouteDependencies,
) {
  const { access, drafts, catalog, audit, events } = dependencies;

  app.get('/moderation/drafts', async (request) => {
    const actor = await access.requireModerator(request);
    return { items: drafts.list(actor) };
  });

  app.post(
    '/moderation/drafts',
    { bodyLimit: jsonBodyLimit },
    async (request, reply) => {
      const actor = await access.requireModerator(request);
      const draft = drafts.create(actor, readCreateDraft(request.body));
      return reply.code(201).send(draft);
    },
  );

  app.get<{ Params: DraftParams }>(
    '/moderation/drafts/:draftId',
    async (request) => {
      const actor = await access.requireModerator(request);
      return drafts.get(actor, readDraftId(request.params.draftId));
    },
  );

  app.patch<{ Params: DraftParams }>(
    '/moderation/drafts/:draftId',
    { bodyLimit: jsonBodyLimit },
    async (request) => {
      const actor = await access.requireModerator(request);
      return drafts.update(
        actor,
        readDraftId(request.params.draftId),
        readUpdateDraft(request.body),
      );
    },
  );

  app.delete<{ Params: DraftParams }>(
    '/moderation/drafts/:draftId',
    async (request, reply) => {
      const actor = await access.requireModerator(request);
      drafts.remove(actor, readDraftId(request.params.draftId));
      return reply.code(204).send();
    },
  );

  app.post<{ Params: DraftParams }>(
    '/moderation/drafts/:draftId/publish',
    async (request) => {
      const actor = await access.requireModerator(request);
      const eventId = drafts.publish(
        actor,
        readDraftId(request.params.draftId),
      );
      return catalog.getPublic(eventId);
    },
  );

  app.get<{ Params: EventParams }>(
    '/moderation/events/:eventId/history',
    async (request) => {
      const actor = await access.requireModerator(request);
      const eventId = readEventId(request.params.eventId);
      const event = events.find(eventId);
      if (
        !event ||
        (actor.role !== 'admin' && event.authorId !== actor.userId)
      ) {
        throw new HttpError(404, 'EVENT_NOT_FOUND', 'Event not found');
      }
      return {
        items: audit.listForEvent(event.id).map((entry) => ({
          action: entry.action,
          actorId: entry.actorId,
          occurredAt: entry.occurredAt.toISOString(),
          reason: entry.reason,
          beforeValues: entry.beforeValues,
          afterValues: entry.afterValues,
        })),
      };
    },
  );
}
