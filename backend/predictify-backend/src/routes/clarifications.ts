import type { FastifyInstance } from 'fastify';
import type { AccessControl } from '../access/access.js';
import type { EventCatalogService } from '../events/catalog.js';
import type { ClarificationsService } from '../events/clarifications.js';
import {
  readClarification,
  readImageRemoval,
  readImageUpdate,
} from '../events/clarification-input.js';
import { readEventId } from '../events/input.js';

type EventParams = {
  eventId: string;
};

type ClarificationRouteDependencies = {
  access: AccessControl;
  clarifications: ClarificationsService;
  catalog: EventCatalogService;
};

const jsonBodyLimit = 16384;

export async function clarificationRoutes(
  app: FastifyInstance,
  dependencies: ClarificationRouteDependencies,
) {
  const { access, clarifications, catalog } = dependencies;

  app.post<{ Params: EventParams }>(
    '/moderation/events/:eventId/clarifications',
    { bodyLimit: jsonBodyLimit },
    async (request) => {
      const actor = await access.requireModerator(request);
      const eventId = clarifications.amend(
        actor,
        readEventId(request.params.eventId),
        readClarification(request.body),
      );
      return catalog.getPublic(eventId);
    },
  );

  app.put<{ Params: EventParams }>(
    '/moderation/events/:eventId/image',
    { bodyLimit: jsonBodyLimit },
    async (request) => {
      const actor = await access.requireModerator(request);
      const input = readImageUpdate(request.body);
      return {
        imageUrl: clarifications.setImage(
          actor,
          readEventId(request.params.eventId),
          input.imageUrl,
          input.reason,
        ),
      };
    },
  );

  app.post<{ Params: EventParams }>(
    '/moderation/events/:eventId/image/remove',
    { bodyLimit: jsonBodyLimit },
    async (request) => {
      const actor = await access.requireModerator(request);
      const { reason } = readImageRemoval(request.body);
      return {
        imageUrl: clarifications.removeImage(
          actor,
          readEventId(request.params.eventId),
          reason,
        ),
      };
    },
  );
}
