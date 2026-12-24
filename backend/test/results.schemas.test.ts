import { describe, expect, it } from 'vitest';
import { confirmBody, eventParams } from '../src/modules/results/schemas.js';

describe('confirmBody', () => {
  const valid = {
    expectedStatus: 'awaiting_result',
    expectedRevision: 0,
    outcomeId: 31,
    explanation: '  В протоколе указан A.  ',
    source: 'Протокол организатора',
  };

  it('обрезает пробелы и принимает корректное тело', () => {
    expect(confirmBody.parse(valid).explanation).toBe('В протоколе указан A.');
  });

  it('принимает длинные объяснение и источник', () => {
    const explanation = 'а'.repeat(5001);
    const source = 'б'.repeat(2001);

    expect(confirmBody.parse({ ...valid, explanation, source })).toEqual({
      ...valid,
      explanation,
      source,
    });
  });

  it('отклоняет неизвестные поля, пустой текст и неверный статус', () => {
    expect(() => confirmBody.parse({ ...valid, authorId: 1 })).toThrow();
    expect(() => confirmBody.parse({ ...valid, explanation: '   ' })).toThrow();
    expect(() => confirmBody.parse({ ...valid, source: '' })).toThrow();
    expect(() =>
      confirmBody.parse({ ...valid, expectedStatus: 'done' }),
    ).toThrow();
    expect(() =>
      confirmBody.parse({ ...valid, expectedRevision: -1 }),
    ).toThrow();
    expect(() => confirmBody.parse({ ...valid, outcomeId: 0 })).toThrow();
  });
});

describe('eventParams', () => {
  it('принимает положительный id и отклоняет ноль и мусор', () => {
    expect(eventParams.parse({ id: '7' }).id).toBe(7);
    expect(() => eventParams.parse({ id: '0' })).toThrow();
    expect(() => eventParams.parse({ id: 'abc' })).toThrow();
  });
});
