import type { Prisma } from '../../generated/prisma/client.js';
import type {
  CategoryModel,
  EventModel,
  OutcomeModel,
} from '../../generated/prisma/models.js';
import { canManageEvent } from '../access.js';
import type { Actor } from '../auth/sessions.js';
import { HttpError } from '../http/errors.js';
import { imageUrl } from '../images.js';
import type {
  CategoryRepository,
  EventRepository,
  OutcomeRepository,
} from '../repositories.js';

export const EVENT_STATUSES = [
  'draft',
  'open',
  'awaiting_result',
  'calculating',
  'completed',
  'cancelled',
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export type CatalogQuery = {
  search?: string;
  categoryId?: number;
  status?: EventStatus;
  scope?: 'managed';
  limit: number;
  offset: number;
};

const iso = (value: Date | null) => value?.toISOString() ?? null;

function short(
  event: EventModel,
  category: CategoryModel | undefined,
  origin: string,
) {
  return {
    id: event.id,
    question: event.question,
    category: { id: event.categoryId, name: category?.name ?? '' },
    status: event.status,
    imageUrl: imageUrl(origin, event.imageKey),
    updatedAt: event.updatedAt.toISOString(),
    publishedAt: iso(event.publishedAt),
    closesAt: iso(event.closesAt),
    closedAt: iso(event.closedAt),
    expectedResultAt: iso(event.expectedResultAt),
  };
}

export function createCatalogService(deps: {
  events: EventRepository;
  outcomes: OutcomeRepository;
  categories: CategoryRepository;
  origin: string;
}) {
  const { events, outcomes, categories, origin } = deps;

  return {
    list: async (actor: Actor | null, query: CatalogQuery) => {
      if (query.status === 'draft' && query.scope !== 'managed')
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Черновики доступны только в панели управления.',
        );
      if (
        query.scope === 'managed' &&
        actor?.role !== 'admin' &&
        actor?.role !== 'moderator'
      )
        throw new HttpError(403, 'FORBIDDEN', 'Недостаточно полномочий.');

      const where: Prisma.EventWhereInput = {};
      if (query.categoryId !== undefined) where.categoryId = query.categoryId;
      if (query.search)
        where.question = { contains: query.search, mode: 'insensitive' };
      if (query.scope === 'managed') {
        if (query.status === 'draft') {
          where.status = 'draft';
          if (actor?.role !== 'admin') where.authorId = actor?.userId ?? -1;
        } else if (query.status) {
          where.status = query.status;
        } else {
          where.status = { not: 'draft' };
        }
        // #8 will supply assigned category IDs for moderators here.
        if (actor?.role !== 'admin' && query.status !== 'draft')
          where.categoryId = { in: [] };
      } else {
        where.status = query.status ?? { not: 'draft' };
      }

      const [total, rows, allCategories] = await Promise.all([
        events.count(where),
        events.list(
          where,
          query.limit,
          query.offset,
          query.status === 'draft' ? 'updated' : 'published',
        ),
        categories.list(),
      ]);
      const names = new Map(allCategories.map((c) => [c.id, c]));
      return {
        items: rows.map((event) =>
          short(event, names.get(event.categoryId), origin),
        ),
        total,
      };
    },

    get: async (actor: Actor | null, id: number) => {
      const event = await events.findById(id);
      if (!event) throw new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');
      if (event.status === 'draft' && (!actor || !canManageEvent(actor, event)))
        throw new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');

      const [category, list] = await Promise.all([
        categories.findById(event.categoryId),
        outcomes.list(event.id),
      ]);
      const outcomeItems = list.map((outcome: OutcomeModel) => ({
        id: outcome.id,
        name: outcome.name,
        position: outcome.position,
      }));
      return {
        ...short(event, category ?? undefined, origin),
        description: event.description,
        criteria: event.criteria,
        verificationSource: event.verificationSource,
        clarification: event.clarification,
        outcomes: outcomeItems,
        // Filled in by #18 once result confirmation lands.
        result: null,
      };
    },
  };
}
