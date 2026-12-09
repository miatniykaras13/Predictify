import { HttpError } from '../http/errors.js';

export type CreateCategoryInput = {
  name: string;
  description?: string | null;
};

export type UpdateCategoryInput = {
  name?: string;
  description?: string | null;
};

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

function rejectUnknown(
  body: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (Object.keys(body).some((key) => !allowed.includes(key))) {
    throw new HttpError(400, 'INVALID_INPUT', 'Invalid request body');
  }
}

function readDescription(value: unknown): string | null {
  if (value !== null && typeof value !== 'string') {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'description must be a string or null',
    );
  }
  return value;
}

export function readCreateCategory(body: unknown): CreateCategoryInput {
  const object = readObject(body);
  rejectUnknown(object, ['name', 'description']);
  if (typeof object.name !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', 'name must be a string');
  }
  if (object.description === undefined) {
    return { name: object.name };
  }
  return {
    name: object.name,
    description: readDescription(object.description),
  };
}

export function readUpdateCategory(body: unknown): UpdateCategoryInput {
  const object = readObject(body);
  rejectUnknown(object, ['name', 'description']);
  const hasName = Object.hasOwn(object, 'name');
  const hasDescription = Object.hasOwn(object, 'description');
  if (!hasName && !hasDescription) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      'At least one category field is required',
    );
  }

  const changes: UpdateCategoryInput = {};
  if (hasName) {
    if (typeof object.name !== 'string') {
      throw new HttpError(400, 'INVALID_INPUT', 'name must be a string');
    }
    changes.name = object.name;
  }
  if (hasDescription) {
    changes.description = readDescription(object.description);
  }
  return changes;
}

export function readReason(body: unknown): string {
  const object = readObject(body);
  rejectUnknown(object, ['reason']);
  if (typeof object.reason !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', 'reason must be a string');
  }
  return object.reason;
}

export function readCategoryId(value: string): string {
  if (!/^[1-9][0-9]{0,18}$/.test(value)) {
    throw new HttpError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
  }
  return value;
}
