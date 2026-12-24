/**
 * Расчёт коэффициентов исходов по правилам FR-10/FR-11 (README).
 *
 * K = min(N / n, 10), округление до сотых, половина вверх.
 * Значения хранятся в сотых долях (K × 100), чтобы избежать ошибок
 * плавающей арифметики на границах .xx5. Очки при верном прогнозе: 100 × K,
 * то есть в целых единицах совпадает с K в сотых.
 */

export const MAX_COEFFICIENT_HUNDREDTHS = 1000;

export interface OutcomeVotes {
  id: number;
  votes: number;
}

export interface OutcomeCoefficient {
  id: number;
  votes: number;
  /** Коэффициент K в сотых: 125 означает 1,25. */
  coefficientHundredths: number;
  /** Предварительная награда за верный прогноз, очки. Не фиксируется до закрытия. */
  previewPoints: number;
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
}

/**
 * Коэффициент одного исхода в сотых.
 * @param totalVotes N — всего прогнозов события
 * @param outcomeVotes n — прогнозов на этот исход
 * @param outcomeCount число исходов события (для случая N = 0)
 */
export function coefficientHundredths(
  totalVotes: number,
  outcomeVotes: number,
  outcomeCount: number,
): number {
  assertNonNegativeInteger(totalVotes, 'totalVotes');
  assertNonNegativeInteger(outcomeVotes, 'outcomeVotes');
  assertNonNegativeInteger(outcomeCount, 'outcomeCount');
  if (outcomeVotes > totalVotes) {
    throw new RangeError('outcomeVotes cannot exceed totalVotes');
  }
  if (totalVotes === 0) {
    return Math.min(outcomeCount, 10) * 100;
  }
  if (outcomeVotes === 0) {
    return MAX_COEFFICIENT_HUNDREDTHS;
  }
  // floor(100·N/n + 1/2) = floor((200·N + n) / (2·n)) — целочисленное округление half-up.
  const raw = Math.floor(
    (200 * totalVotes + outcomeVotes) / (2 * outcomeVotes),
  );
  return Math.min(raw, MAX_COEFFICIENT_HUNDREDTHS);
}

/** Коэффициенты всех исходов события, включая исходы без голосов. */
export function computeOutcomeCoefficients(
  outcomes: readonly OutcomeVotes[],
): OutcomeCoefficient[] {
  const totalVotes = outcomes.reduce((sum, outcome) => sum + outcome.votes, 0);
  return outcomes.map((outcome) => {
    const coefficient = coefficientHundredths(
      totalVotes,
      outcome.votes,
      outcomes.length,
    );
    return {
      id: outcome.id,
      votes: outcome.votes,
      coefficientHundredths: coefficient,
      previewPoints: coefficient,
    };
  });
}

/** Форматирование для интерфейса: 125 → "1,25". */
export function formatCoefficient(hundredths: number): string {
  const whole = Math.floor(hundredths / 100);
  const fraction = String(hundredths % 100).padStart(2, '0');
  return `${whole},${fraction}`;
}
