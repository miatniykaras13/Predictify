import { z } from 'zod';
import { EVENT_STATUSES } from '../../events/status.js';

const MAX_INT32 = 2_147_483_647;
const positiveInt32 = z.int().positive().max(MAX_INT32);
const requiredText = z.string().trim().min(1);

export const eventParams = z.strictObject({
  id: z.coerce.number().pipe(positiveInt32),
});

const expectedState = z.strictObject({
  expectedStatus: z.enum(EVENT_STATUSES),
  expectedRevision: z.int().min(0).max(MAX_INT32),
});

export type ExpectedState = z.infer<typeof expectedState>;

export const confirmBody = expectedState.extend({
  outcomeId: positiveInt32,
  explanation: requiredText,
  source: requiredText,
});
export type ConfirmInput = z.infer<typeof confirmBody>;
