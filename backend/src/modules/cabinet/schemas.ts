import { z } from 'zod';

const integer = z.string().regex(/^\d+$/).transform(Number);

export const ownerParams = z.strictObject({
  id: integer.pipe(z.int32().positive()),
});

export const historyQuery = z.strictObject({
  status: z
    .enum(['active', 'pending', 'correct', 'incorrect', 'cancelled'])
    .optional(),
  limit: integer.pipe(z.int().min(1).max(100)).default(20),
  offset: integer.pipe(z.int().nonnegative()).default(0),
});

export type HistoryQuery = z.infer<typeof historyQuery>;
