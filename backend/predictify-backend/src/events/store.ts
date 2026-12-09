import type { EventRecord } from './model.js';

export interface EventsStore {
  list(): EventRecord[];
  find(id: string): EventRecord | undefined;
  insert(event: EventRecord): void;
  replace(event: EventRecord): void;
  remove(id: string): void;
  nextId(): string;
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
 * applied. Drafts and published events share one collection, like the planned
 * `app.events` table; the owner asked not to change the database schema yet.
 */
export function createInMemoryEventsStore(
  seed: readonly EventRecord[] = [],
): EventsStore {
  const items = new Map<string, EventRecord>();
  let nextId = 1n;

  for (const event of seed) {
    items.set(event.id, copy(event));
    const id = BigInt(event.id);
    if (id >= nextId) nextId = id + 1n;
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
    replace(event) {
      if (!items.has(event.id)) {
        throw new Error(`Event ${event.id} does not exist`);
      }
      items.set(event.id, copy(event));
    },
    remove(id) {
      items.delete(id);
    },
    nextId() {
      return (nextId++).toString();
    },
  };
}
