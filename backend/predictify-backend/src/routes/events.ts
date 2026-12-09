import type { FastifyInstance } from 'fastify';
import type { EventCatalogService } from '../events/catalog.js';
import { readEventId, readEventListQuery } from '../events/input.js';

type EventParams = {
  eventId: string;
};

type EventRouteDependencies = {
  catalog: EventCatalogService;
};

export async function eventRoutes(
  app: FastifyInstance,
  dependencies: EventRouteDependencies,
) {
  const { catalog } = dependencies;

  app.get('/events', async (request) =>
    catalog.list(readEventListQuery(request.query)),
  );

  app.get<{ Params: EventParams }>('/events/:eventId', async (request) =>
    catalog.getPublic(readEventId(request.params.eventId)),
  );
}
