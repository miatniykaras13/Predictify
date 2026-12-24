import { Prisma } from '../../../generated/prisma/client.js';
import { avatarUrl } from '../../auth/avatars.js';
import { prisma } from '../../db/prisma.js';

type RankRow = { rank: bigint; points: bigint; correctCount: bigint };
type UserRow = {
  userId: number;
  displayName: string;
  avatarKey: string | null;
};
type PageRow = { total: bigint } & (
  | (RankRow & UserRow)
  | {
      rank: null;
      points: null;
      correctCount: null;
      userId: null;
      displayName: null;
      avatarKey: null;
    }
);

function ranked(categoryId: number | undefined) {
  const category =
    categoryId === undefined
      ? Prisma.empty
      : Prisma.sql`AND e.category_id = ${categoryId}`;
  // Match activeAwards: only the current version of a completed event contributes.
  return Prisma.sql`
    WITH scores AS (
      SELECT f.user_id, SUM(a.points) AS points,
             COUNT(*) FILTER (WHERE a.points > 0) AS correct_count
      FROM app.events e
      JOIN app.forecast_awards a
        ON a.event_id = e.id AND a.version_id = e.current_version_id
      JOIN app.forecasts f
        ON f.event_id = a.event_id AND f.id = a.forecast_id
      WHERE e.status = 'completed' ${category}
      GROUP BY f.user_id
    ),
    ranked AS (
      SELECT user_id, points, correct_count,
             RANK() OVER (ORDER BY points DESC) AS rank
      FROM scores
    )
  `;
}

function safeNumber(value: bigint) {
  const number = Number(value);
  if (!Number.isSafeInteger(number))
    throw new RangeError('Leaderboard value exceeds the safe integer range');
  return number;
}

function rankFields(row: RankRow) {
  return {
    rank: safeNumber(row.rank),
    points: safeNumber(row.points),
    correctCount: safeNumber(row.correctCount),
  };
}

export async function listLeaderboard({
  categoryId,
  limit,
  offset,
}: {
  categoryId?: number;
  limit: number;
  offset: number;
}) {
  // Keep the count on empty pages and read ranks and total from the same snapshot.
  const rows = await prisma.$queryRaw<PageRow[]>`
    ${ranked(categoryId)}
    SELECT totals.total, page.rank, page.points, page.correct_count AS "correctCount",
           page.user_id AS "userId", u.display_name AS "displayName", u.avatar_key AS "avatarKey"
    FROM (SELECT COUNT(*) AS total FROM ranked) totals
    LEFT JOIN (
      SELECT * FROM ranked
      ORDER BY rank, user_id
      LIMIT ${limit} OFFSET ${offset}
    ) page ON true
    LEFT JOIN app.users u ON u.id = page.user_id
    ORDER BY page.rank, page.user_id
  `;
  const items = await Promise.all(
    rows
      .filter((row) => row.rank !== null)
      .map(async (row) => ({
        ...rankFields(row),
        user: {
          id: row.userId,
          displayName: row.displayName,
          avatarUrl: await avatarUrl(row.avatarKey),
        },
      })),
  );
  return { items, total: safeNumber(rows[0]?.total ?? 0n) };
}

export async function findLeaderboardRank(
  userId: number,
  categoryId?: number,
  db: Prisma.TransactionClient = prisma,
) {
  const [row] = await db.$queryRaw<RankRow[]>`
    ${ranked(categoryId)}
    SELECT rank, points, correct_count AS "correctCount"
    FROM ranked WHERE user_id = ${userId}
  `;
  return row ? rankFields(row) : { rank: null, points: 0, correctCount: 0 };
}
