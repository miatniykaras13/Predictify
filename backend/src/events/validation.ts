import { z } from 'zod';

export const EVENT_LIMITS = {
  question: 500,
  description: 4000,
  criteria: 4000,
  verificationSource: 1000,
  outcomeName: 200,
} as const;

export const draftInput = z.strictObject({
  categoryId: z.number().int().positive().optional(),
  question: z.string().max(EVENT_LIMITS.question).nullable().optional(),
  description: z.string().max(EVENT_LIMITS.description).nullable().optional(),
  closesAt: z.iso.datetime({ offset: true }).nullable().optional(),
  expectedResultAt: z.iso.datetime({ offset: true }).nullable().optional(),
  criteria: z.string().max(EVENT_LIMITS.criteria).nullable().optional(),
  verificationSource: z
    .string()
    .max(EVENT_LIMITS.verificationSource)
    .nullable()
    .optional(),
});

const outcomeName = z.string().max(EVENT_LIMITS.outcomeName);
export const outcomeInput = z.strictObject({ name: outcomeName });
export const outcomePatchInput = z.strictObject({
  name: outcomeName.optional(),
  position: z.number().int().positive().optional(),
});

export type DraftInput = z.infer<typeof draftInput>;
export type OutcomeInput = z.infer<typeof outcomePatchInput>;

export const publishedTextInput = draftInput
  .pick({ question: true, description: true })
  .extend({ question: z.string().max(EVENT_LIMITS.question).optional() })
  .refine(
    (body) => body.question !== undefined || body.description !== undefined,
    {
      message: 'Укажите question или description.',
    },
  );
export type PublishedTextInput = z.infer<typeof publishedTextInput>;
