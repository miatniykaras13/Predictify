import type { EventRecord } from './model.js';

export interface EventsStore {
  list(): EventRecord[];
  find(id: string): EventRecord | undefined;
  insert(event: EventRecord): void;
}

function copy(event: EventRecord): EventRecord {
  return {
    ...event,
    outcomes: event.outcomes.map((outcome) => ({ ...outcome })),
    result: event.result ? { ...event.result } : null,
  };
}

/**
 * Process-local storage used until the PostgreSQL schema from #10/#12 can be
 * applied. Read-only consumers (#11) use `list`/`find`; writers added by #12
 * can extend this interface without changing the catalog.
 */
export function createInMemoryEventsStore(
  seed: readonly EventRecord[] = [],
): EventsStore {
  const items = new Map<string, EventRecord>();

  for (const event of seed) {
    items.set(event.id, copy(event));
  }

  return {
    list() {
      return [...items.values()].map(copy);
    },
    find(id) {
      const event = items.get(id);
      return event ? copy(event) : undefined;
    },
    insert(event) {
      items.set(event.id, copy(event));
    },
  };
}
