import { HttpError } from '../http/errors.js';
import { normalizeEventText, outcomeLabelKey } from './model.js';

const questionLimit = 500;
const clarificationLimit = 2000;
const criteriaLimit = 2000;
const sourceLimit = 2000;
const imageUrlLimit = 2048;
const outcomeLabelLimit = 120;
const maxOutcomes = 20;

const dateTimePattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export type DraftFields = {
  categoryId?: string;
  question?: string | null;
  clarification?: string | null;
  predictionsCloseAt?: Date | null;
  expectedResultAt?: Date | null;
  resolutionCriteria?: string | null;
  resolutionSource?: string | null;
  imageUrl?: string | null;
  outcomes?: { label: string }[];
};

export type CreateDraftInput = DraftFields & { categoryId: string };

const allowedFields = [
  'categoryId',
  'question',
  'clarification',
  'predictionsCloseAt',
  'expectedResultAt',
  'resolutionCriteria',
  'resolutionSource',
  'imageUrl',
  'outcomes',
] as const;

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
    throw new HttpError(400, 'INVALID_INPUT', 'Invalid request body');
  }
}

function readText(value: unknown, name: string, limit: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', `${name} must be a string`);
  }
  const text = normalizeEventText(value);
  if (!text) return null;
  if (text.length > limit) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      `${name} must be at most ${limit} characters`,
    );
  }
  return text;
}

function readDate(value: unknown, name: string): Date | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !dateTimePattern.test(value)) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      `${name} must be an ISO 8601 date-time with a time zone`,
    );
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, 'INVALID_INPUT', `${name} is not a valid date`);
  }
  return date;
}

function readImageUrl(value: unknown): string | null {
  if (value === null) return null;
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

function readOutcomes(value: unknown): { label: string }[] {
  if (!Array.isArray(value)) {
    throw new HttpError(400, 'INVALID_INPUT', 'outcomes must be an array');
  }
  if (value.length > maxOutcomes) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      `At most ${maxOutcomes} outcomes are allowed`,
    );
  }

  const seen = new Set<string>();
  return value.map((item) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      Array.isArray(item) ||
      Object.getPrototypeOf(item) !== Object.prototype
    ) {
      throw new HttpError(400, 'INVALID_INPUT', 'Invalid outcome');
    }
    const outcome = item as Record<string, unknown>;
    if (Object.keys(outcome).some((key) => key !== 'label')) {
      throw new HttpError(400, 'INVALID_INPUT', 'Invalid outcome');
    }
    const label = readText(outcome.label, 'outcome.label', outcomeLabelLimit);
    if (!label) {
      throw new HttpError(
        400,
        'INVALID_OUTCOME_LABEL',
        'Outcome label must not be empty',
      );
    }
    const key = outcomeLabelKey(label);
    if (seen.has(key)) {
      throw new HttpError(
        400,
        'DUPLICATE_OUTCOME',
        'Outcome labels must be unique',
      );
    }
    seen.add(key);
    return { label };
  });
}

function readCategoryId(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value)) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'categoryId must be a positive integer',
    );
  }
  return value;
}

export function readCreateDraft(body: unknown): CreateDraftInput {
  const object = readObject(body);
  rejectUnknown(object);
  const input: CreateDraftInput = {
    categoryId: readCategoryId(object.categoryId),
  };
  assignFields(input, object);
  return input;
}

export function readUpdateDraft(body: unknown): DraftFields {
  const object = readObject(body);
  rejectUnknown(object);
  if (Object.keys(object).length === 0) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'At least one draft field is required',
    );
  }
  const changes: DraftFields = {};
  assignFields(changes, object);
  return changes;
}

function assignFields(target: DraftFields, object: Record<string, unknown>) {
  if (Object.hasOwn(object, 'categoryId')) {
    target.categoryId = readCategoryId(object.categoryId);
  }
  if (Object.hasOwn(object, 'question')) {
    target.question = readText(object.question, 'question', questionLimit);
  }
  if (Object.hasOwn(object, 'clarification')) {
    target.clarification = readText(
      object.clarification,
      'clarification',
      clarificationLimit,
    );
  }
  if (Object.hasOwn(object, 'predictionsCloseAt')) {
    target.predictionsCloseAt = readDate(
      object.predictionsCloseAt,
      'predictionsCloseAt',
    );
  }
  if (Object.hasOwn(object, 'expectedResultAt')) {
    target.expectedResultAt = readDate(
      object.expectedResultAt,
      'expectedResultAt',
    );
  }
  if (Object.hasOwn(object, 'resolutionCriteria')) {
    target.resolutionCriteria = readText(
      object.resolutionCriteria,
      'resolutionCriteria',
      criteriaLimit,
    );
  }
  if (Object.hasOwn(object, 'resolutionSource')) {
    target.resolutionSource = readText(
      object.resolutionSource,
      'resolutionSource',
      sourceLimit,
    );
  }
  if (Object.hasOwn(object, 'imageUrl')) {
    target.imageUrl = readImageUrl(object.imageUrl);
  }
  if (Object.hasOwn(object, 'outcomes')) {
    target.outcomes = readOutcomes(object.outcomes);
  }
}

export function readDraftId(value: string): string {
  if (!/^[1-9][0-9]{0,18}$/.test(value)) {
    throw new HttpError(404, 'DRAFT_NOT_FOUND', 'Draft not found');
  }
  return value;
}
