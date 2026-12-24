import { Prisma } from '../../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import { activeAwards } from '../results/awards.js';
import { findLeaderboardRank } from '../results/leaderboard.js';

export function getStats(userId: number) {
  return prisma.$transaction(
    async (db) => {
      const { rank, points, correctCount } = await findLeaderboardRank(
        userId,
        undefined,
        db,
      );
      const settledCount = await db.forecastAward.count({
        where: { ...activeAwards, forecast: { userId } },
      });
      return {
        balance: points,
        rank,
        correctCount,
        settledCount,
        accuracy: settledCount
          ? Math.round((10000 * correctCount) / settledCount) / 100
          : null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
