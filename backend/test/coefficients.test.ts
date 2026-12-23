import { describe, expect, it } from 'vitest';
import {
  computeOutcomeCoefficients,
  coefficientHundredths,
  formatCoefficient,
} from '../src/forecasts/coefficients.js';

describe('coefficientHundredths', () => {
  it('uses min(outcomes, 10) when nobody has voted', () => {
    expect(coefficientHundredths(0, 0, 3)).toBe(300);
    expect(coefficientHundredths(0, 0, 12)).toBe(1000);
  });

  it('gives 10 for an outcome without votes when the event has votes', () => {
    expect(coefficientHundredths(10, 0, 2)).toBe(1000);
  });

  it('caps the coefficient at 10', () => {
    expect(coefficientHundredths(100, 1, 2)).toBe(1000);
  });

  it('rounds half up: 9 total, 8 on the outcome gives 1,13', () => {
    expect(coefficientHundredths(9, 8, 2)).toBe(113);
  });

  it('rejects invalid input', () => {
    expect(() => coefficientHundredths(3, 4, 2)).toThrow(RangeError);
    expect(() => coefficientHundredths(-1, 0, 2)).toThrow(RangeError);
    expect(() => coefficientHundredths(1.5, 1, 2)).toThrow(RangeError);
  });
});

describe('computeOutcomeCoefficients', () => {
  it('matches the README example: 8/2 votes give 1,25 and 5,00 (500 points)', () => {
    const result = computeOutcomeCoefficients([
      { id: 31, votes: 8 },
      { id: 32, votes: 2 },
    ]);
    expect(result.map((o) => formatCoefficient(o.coefficientHundredths))).toEqual(['1,25', '5,00']);
    expect(result[1]?.previewPoints).toBe(500);
  });

  it('after a new vote for B (3 of 11) gives 3,67 and 367 points', () => {
    const result = computeOutcomeCoefficients([
      { id: 31, votes: 8 },
      { id: 32, votes: 3 },
    ]);
    expect(formatCoefficient(result[1]!.coefficientHundredths)).toBe('3,67');
    expect(result[1]!.previewPoints).toBe(367);
  });

  it('11/1/0 gives 1,09 / 10,00 / 10,00 and keeps zero-vote outcomes', () => {
    const result = computeOutcomeCoefficients([
      { id: 1, votes: 11 },
      { id: 2, votes: 1 },
      { id: 3, votes: 0 },
    ]);
    expect(result.map((o) => formatCoefficient(o.coefficientHundredths))).toEqual([
      '1,09',
      '10,00',
      '10,00',
    ]);
  });
});