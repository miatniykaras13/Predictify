import { HttpError } from '../../http/errors.js';

export const forbidden = () =>
  new HttpError(403, 'FORBIDDEN', 'Недостаточно полномочий.');
export const notFound = () =>
  new HttpError(404, 'NOT_FOUND', 'Событие не найдено.');
export const conflict = (message: string) =>
  new HttpError(409, 'CONFLICT', message);
export const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);

export class SettlementError extends Error {
  constructor(
    readonly eventId: number,
    readonly versionId: number | null,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}
