export type AuditEntry = {
  id: string;
  action: string;
  actorId: string | null;
  occurredAt: Date;
  objectType: string;
  objectId: string;
  categoryId: string | null;
  reason: string | null;
  beforeValues: unknown;
  afterValues: unknown;
};

export type NewAuditEntry = Omit<AuditEntry, 'id' | 'occurredAt'> & {
  occurredAt?: Date;
};

export interface AuditStore {
  append(entry: NewAuditEntry): AuditEntry;
  listForEvent(eventId: string): AuditEntry[];
}

/**
 * Minimal process-local audit journal for the event lifecycle.
 *
 * #8 owns the shared audit store and its migration; until it lands, event
 * actions are recorded here so the history endpoint and #13 have data to read.
 */
export function createInMemoryAuditStore(
  now: () => Date = () => new Date(),
): AuditStore {
  const items: AuditEntry[] = [];
  let nextId = 1n;

  return {
    append(entry) {
      const stored: AuditEntry = {
        ...entry,
        id: (nextId++).toString(),
        occurredAt: entry.occurredAt ?? now(),
      };
      items.push(stored);
      return { ...stored };
    },
    listForEvent(eventId) {
      return items
        .filter(
          (entry) => entry.objectType === 'event' && entry.objectId === eventId,
        )
        .sort((left, right) => {
          const time = left.occurredAt.getTime() - right.occurredAt.getTime();
          if (time !== 0) return time;
          const a = BigInt(left.id);
          const b = BigInt(right.id);
          return a < b ? -1 : a > b ? 1 : 0;
        })
        .map((entry) => ({ ...entry }));
    },
  };
}
