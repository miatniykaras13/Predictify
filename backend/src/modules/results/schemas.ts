import { z } from 'zod';
import { EVENT_STATUSES } from './types.js';

const int32 = z.int().positive().max(2147483647);
const text = (max: number) => z.string().trim().min(1).max(max);

export const eventParams = z.strictObject({
  id: z.coerce.number().pipe(int32),
});

const expected = {
  expectedStatus: z.enum(EVENT_STATUSES),
  expectedRevision: z.int().min(0).max(2147483647),
};

export const confirmBody = z.strictObject({
  ...expected,
  outcomeId: int32,
  explanation: text(5000),
  source: text(2000),
});
export type ConfirmInput = z.infer<typeof confirmBody>;
