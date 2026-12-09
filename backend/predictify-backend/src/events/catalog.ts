import type { CategoriesService } from '../categories/service.js';
import { HttpError } from '../http/errors.js';
import type {
  EventDetails,
  EventRecord,
  EventResult,
  EventResultRecord,
  EventSummary,
  PublicEventStatus,
} from './model.js';
import type { EventsStore } from './store.js';

export type EventListQuery = {
  query?: string;
  categoryId?: string;
  status?: PublicEventStatus;
  limit: number;
  offset: number;
};

type PublishedEventRecord = EventRecord & {
  status: PublicEventStatus;
  publishedAt: Date;
};

function isPublished(event: EventRecord): event is PublishedEventRecord {
  return event.status !== 'draft' && event.publishedAt !== null;
}

function compareIdsDescending(left: string, right: string): number {
  const a = BigInt(left);
  const b = BigInt(right);
  return a < b ? 1 : a > b ? -1 : 0;
}

function compareEvents(left: EventRecord, right: EventRecord): number {
  const leftTime = left.publishedAt?.getTime() ?? 0;
  const rightTime = right.publishedAt?.getTime() ?? 0;
  if (leftTime !== rightTime) {
    return rightTime - leftTime;
  }
  return compareIdsDescending(left.id, right.id);
}

export function createEventCatalog(dependencies: {
  events: EventsStore;
  categories: CategoriesService;
  /**
   * Current or final odds are owned by the predictions module (#14/#17).
   * The catalog only reads them; `null` means "not available yet".
   */
  currentOdds?: (input: {
    eventId: string;
    outcomeId: string;
    status: PublicEventStatus;
  }) => number | null;
  now?: () => Date;
}) {
  const now = dependencies.now ?? (() => new Date());

  function toSummary(event: PublishedEventRecord, at: Date): EventSummary {
    const category = dependencies.categories.find(event.categoryId);
    if (!category) {
      throw new Error(
        `Category ${event.categoryId} of event ${event.id} is missing`,
      );
    }

    return {
      id: event.id,
      category: { id: category.id, name: category.name },
      question: event.question,
      status: event.status,
      publishedAt: event.publishedAt.toISOString(),
      predictionsCloseAt: event.predictionsCloseAt.toISOString(),
      expectedResultAt: event.expectedResultAt.toISOString(),
      acceptingPredictions:
        event.status === 'open' &&
        at.getTime() < event.predictionsCloseAt.getTime(),
      imageUrl: event.imageUrl,
    };
  }

  function toResult(result: EventResultRecord | null): EventResult | null {
    return result
      ? {
          ...result,
          confirmedAt: result.confirmedAt.toISOString(),
        }
      : null;
  }

  function toDetails(event: PublishedEventRecord, at: Date): EventDetails {
    return {
      ...toSummary(event, at),
      clarification: event.clarification,
      resolutionCriteria: event.resolutionCriteria,
      resolutionSource: event.resolutionSource,
      closedAt: event.closedAt ? event.closedAt.toISOString() : null,
      outcomes: event.outcomes.map((outcome) => ({
        id: outcome.id,
        label: outcome.label,
        odds:
          dependencies.currentOdds?.({
            eventId: event.id,
            outcomeId: outcome.id,
            status: event.status,
          }) ?? null,
      })),
      result: toResult(event.result),
    };
  }

  return {
    list(query: EventListQuery): { items: EventSummary[] } {
      const at = now();
      const search = query.query?.toLowerCase();
      const events = dependencies.events
        .list()
        .filter(isPublished)
        .filter(
          (event) => !search || event.question.toLowerCase().includes(search),
        )
        .filter(
          (event) => !query.categoryId || event.categoryId === query.categoryId,
        )
        .filter((event) => !query.status || event.status === query.status)
        .sort(compareEvents);

      return {
        items: events
          .slice(query.offset, query.offset + query.limit)
          .map((event) => toSummary(event, at)),
      };
    },

    getPublic(id: string): EventDetails {
      const event = dependencies.events.find(id);
      if (!event || !isPublished(event)) {
        throw new HttpError(404, 'EVENT_NOT_FOUND', 'Event not found');
      }
      return toDetails(event, now());
    },
  };
}

export type EventCatalogService = ReturnType<typeof createEventCatalog>;
