import type { Prisma } from '../../../generated/prisma/client.js';

// Historical and partially processed awards remain available for audit.
export const activeAwards = {
  version: { currentFor: { is: { status: 'completed' } } },
} satisfies Prisma.ForecastAwardWhereInput;
