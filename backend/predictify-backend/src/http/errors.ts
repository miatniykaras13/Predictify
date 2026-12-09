export type HttpErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415;

export class HttpError extends Error {
  constructor(
    readonly statusCode: HttpErrorStatus,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
