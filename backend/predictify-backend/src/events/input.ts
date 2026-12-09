import { HttpError } from '../http/errors.js';
import { isPublicEventStatus, type PublicEventStatus } from './model.js';
import type { EventListQuery } from './catalog.js';

const defaultLimit = 20;
const maxLimit = 100;
const maxSearchLength = 200;

function readInteger(
  value: unknown,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) {
    throw new HttpError(400, 'INVALID_QUERY', `${name} must be an integer`);
  }
  const number = Number(value);
  if (number < minimum || number > maximum) {
    throw new HttpError(
      400,
      'INVALID_QUERY',
      `${name} must be between ${minimum} and ${maximum}`,
    );
  }
  return number;
}

function readString(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_QUERY', `${name} must be a string`);
  }
  return value;
}

function readCategoryId(value: unknown): string | undefined {
  const categoryId = readString(value, 'categoryId')?.trim();
  if (categoryId === undefined || categoryId === '') return undefined;
  if (!/^[1-9][0-9]{0,18}$/.test(categoryId)) {
    throw new HttpError(
      400,
      'INVALID_QUERY',
      'categoryId must be a positive integer',
    );
  }
  return categoryId;
}

function readStatus(value: unknown): PublicEventStatus | undefined {
  const status = readString(value, 'status')?.trim();
  if (status === undefined || status === '') return undefined;
  if (!isPublicEventStatus(status)) {
    throw new HttpError(400, 'INVALID_QUERY', 'status is not a public state');
  }
  return status;
}

function readSearch(value: unknown): string | undefined {
  const query = readString(value, 'query')?.trim();
  if (query === undefined || query === '') return undefined;
  if (query.length > maxSearchLength) {
    throw new HttpError(
      400,
      'INVALID_QUERY',
      `query must be at most ${maxSearchLength} characters`,
    );
  }
  return query;
}

export function readEventListQuery(raw: unknown): EventListQuery {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new HttpError(400, 'INVALID_QUERY', 'Invalid query string');
  }
  const query = raw as Record<string, unknown>;
  return {
    query: readSearch(query.query),
    categoryId: readCategoryId(query.categoryId),
    status: readStatus(query.status),
    limit: readInteger(query.limit, 'limit', defaultLimit, 1, maxLimit),
    offset: readInteger(query.offset, 'offset', 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

export function readEventId(value: string): string {
  if (!/^[1-9][0-9]{0,18}$/.test(value)) {
    throw new HttpError(404, 'EVENT_NOT_FOUND', 'Event not found');
  }
  return value;
}
