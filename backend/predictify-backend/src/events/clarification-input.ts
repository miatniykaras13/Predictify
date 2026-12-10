import { HttpError } from '../http/errors.js';
import { normalizeEventText } from './model.js';

const questionLimit = 500;
const clarificationLimit = 2000;
const imageUrlLimit = 2048;
const reasonLimit = 1000;

const dateTimePattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The clarification endpoint accepts only amendment fields. Protected event
 * attributes (category, outcomes, deadline, criteria, source, status) are
 * rejected as unknown input, so they cannot be changed after publication.
 */
const allowedFields = [
  'question',
  'clarification',
  'expectedResultAt',
  'reason',
] as const;

export type ClarificationInput =
  | { kind: 'question'; value: string; reason: string }
  | { kind: 'clarification'; value: string | null; reason: string }
  | { kind: 'expectedResultAt'; value: Date; reason: string };

function readObject(body: unknown): Record<string, unknown> {
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    Object.getPrototypeOf(body) !== Object.prototype
  ) {
    throw new HttpError(400, 'INVALID_INPUT', 'Invalid request body');
  }
  return body as Record<string, unknown>;
}

function rejectUnknown(body: Record<string, unknown>): void {
  const allowed = allowedFields as readonly string[];
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    throw new HttpError(
      400,
      'PROTECTED_FIELD',
      'Only clarification fields can be changed after publication',
    );
  }
}

function readText(value: unknown, name: string, limit: number): string {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', `${name} must be a string`);
  }
  const text = normalizeEventText(value);
  if (!text) {
    throw new HttpError(400, 'INVALID_INPUT', `${name} must not be empty`);
  }
  if (text.length > limit) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      `${name} must be at most ${limit} characters`,
    );
  }
  return text;
}

function readReason(value: unknown): string {
  return readText(value, 'reason', reasonLimit);
}

function readDate(value: unknown): Date {
  if (typeof value !== 'string' || !dateTimePattern.test(value)) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'expectedResultAt must be an ISO 8601 date-time with a time zone',
    );
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'expectedResultAt is not a valid date',
    );
  }
  return date;
}

export function readClarification(body: unknown): ClarificationInput {
  const object = readObject(body);
  rejectUnknown(object);
  const reason = readReason(object.reason);

  const present = (
    ['question', 'clarification', 'expectedResultAt'] as const
  ).filter((field) => Object.hasOwn(object, field));

  if (present.length !== 1) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'Exactly one of question, clarification or expectedResultAt is required',
    );
  }

  const field = present[0];
  if (field === 'question') {
    return {
      kind: field,
      value: readText(object.question, field, questionLimit),
      reason,
    };
  }
  if (field === 'clarification') {
    const value = object.clarification;
    if (value === null) return { kind: field, value: null, reason };
    return {
      kind: field,
      value: readText(value, field, clarificationLimit),
      reason,
    };
  }
  return {
    kind: 'expectedResultAt',
    value: readDate(object.expectedResultAt),
    reason,
  };
}

export type ImageUpdateInput = {
  imageUrl: string;
  reason: string;
};

export function readImageUpdate(body: unknown): ImageUpdateInput {
  const object = readObject(body);
  const allowed = ['imageUrl', 'reason'];
  if (Object.keys(object).some((key) => !allowed.includes(key))) {
    throw new HttpError(400, 'INVALID_INPUT', 'Invalid request body');
  }
  return {
    imageUrl: readImageUrl(object.imageUrl),
    reason: readReason(object.reason),
  };
}

export function readImageRemoval(body: unknown): { reason: string } {
  const object = readObject(body);
  if (Object.keys(object).some((key) => key !== 'reason')) {
    throw new HttpError(400, 'INVALID_INPUT', 'Invalid request body');
  }
  return { reason: readReason(object.reason) };
}

function readImageUrl(value: unknown): string {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', 'imageUrl must be a string');
  }
  const url = value.trim();
  if (url.length > imageUrlLimit) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      `imageUrl must be at most ${imageUrlLimit} characters`,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new HttpError(400, 'INVALID_IMAGE_URL', 'imageUrl is not a URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(
      400,
      'INVALID_IMAGE_URL',
      'imageUrl must use http or https',
    );
  }
  return parsed.toString();
}
