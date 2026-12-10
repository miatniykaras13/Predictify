import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../shared/api/apiRequest';
import { describeAmendmentError } from './format';

function httpError(status: number, error?: string) {
  return new ApiError('http', `HTTP ${status}`, status, {
    ...(error ? { error } : {}),
    message: 'server message',
  });
}

describe('amendment error messages', () => {
  it('explains protected fields and lifecycle conflicts', () => {
    expect(describeAmendmentError(httpError(400, 'PROTECTED_FIELD'))).toContain(
      'только вопрос',
    );
    expect(
      describeAmendmentError(httpError(409, 'EVENT_NOT_PUBLISHED')),
    ).toContain('Черновик');
    expect(describeAmendmentError(httpError(409, 'EVENT_NOT_OPEN'))).toContain(
      'открытого события',
    );
    expect(describeAmendmentError(httpError(409, 'IMAGE_NOT_SET'))).toContain(
      'нет изображения',
    );
    expect(
      describeAmendmentError(httpError(400, 'INVALID_IMAGE_URL')),
    ).toContain('http://');
  });

  it('maps authentication, permission and missing events', () => {
    expect(describeAmendmentError(httpError(401))).toContain('Войдите');
    expect(describeAmendmentError(httpError(403))).toContain(
      'Недостаточно прав',
    );
    expect(describeAmendmentError(httpError(404))).toContain('не найдено');
  });

  it('falls back to the server message and a generic error', () => {
    expect(describeAmendmentError(httpError(400))).toContain('server message');
    expect(describeAmendmentError(new Error('boom'))).toContain('Не удалось');
  });
});
