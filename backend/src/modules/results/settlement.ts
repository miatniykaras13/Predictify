import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../../db/prisma.js';
import { auditResult } from './audit.js';
import { settlementConfig } from './config.js';
import { SettlementError } from './errors.js';

type Job = {
  id: number;
  categoryId: number;
  versionId: number;
  outcomeId: number;
};

async function settleBatch(batchSize: number, excluded: Set<number>) {
  let job: Job | undefined;
  try {
    return await prisma.$transaction(async (db) => {
      [job] = await db.$queryRaw<Job[]>`
        SELECT e.id, e.category_id AS "categoryId",
               v.id AS "versionId", v.outcome_id AS "outcomeId"
        FROM app.events e
        JOIN app.result_versions v ON v.event_id = e.id AND v.id = e.current_version_id
        WHERE e.status = 'calculating'
          AND e.id <> ALL(string_to_array(${[...excluded].join(',')}, ',')::integer[])
        ORDER BY e.updated_at, e.id
        LIMIT 1 FOR UPDATE OF e SKIP LOCKED
      `;
      if (!job) return;
      const { id, versionId, outcomeId } = job;

      await db.$executeRaw`
        INSERT INTO app.forecast_awards (event_id, version_id, forecast_id, points)
        SELECT f.event_id, ${versionId}, f.id,
               CASE WHEN s.outcome_id IS NULL THEN NULL
                    WHEN f.outcome_id = ${outcomeId} THEN (100 * s.applied_coefficient)::integer
                    ELSE 0 END
        FROM app.forecasts f
        LEFT JOIN app.forecast_results s
          ON s.event_id = f.event_id AND s.outcome_id = f.outcome_id
        WHERE f.event_id = ${id}
          AND NOT EXISTS (
            SELECT 1 FROM app.forecast_awards a
            WHERE a.version_id = ${versionId} AND a.forecast_id = f.id
          )
        ORDER BY f.id
        LIMIT ${batchSize}
        ON CONFLICT (version_id, forecast_id) DO NOTHING
      `;

      const [integrity] = await db.$queryRaw<{ pending: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM app.forecasts f WHERE f.event_id = ${id}
            AND NOT EXISTS (
              SELECT 1 FROM app.forecast_awards a
              WHERE a.version_id = ${versionId} AND a.forecast_id = f.id
            )
        ) AS pending
      `;
      if (!integrity) throw new Error('Missing settlement progress');
      if (integrity.pending) return id;

      const [snapshot] = await db.$queryRaw<{ valid: boolean }[]>`
        SELECT NOT EXISTS (
          SELECT 1 FROM app.outcomes o
          LEFT JOIN app.forecast_results s ON s.event_id = o.event_id AND s.outcome_id = o.id
          LEFT JOIN (
            SELECT outcome_id, count(*) AS votes FROM app.forecasts
            WHERE event_id = ${id} GROUP BY outcome_id
          ) f ON f.outcome_id = o.id
          WHERE o.event_id = ${id} AND s.vote_count IS DISTINCT FROM coalesce(f.votes, 0)
        ) AS valid
      `;
      if (!snapshot?.valid)
        throw new Error('Incomplete or inconsistent forecast snapshot');

      const latest = await db.resultRevision.findFirstOrThrow({
        where: { eventId: id },
        orderBy: { revision: 'desc' },
        select: { revision: true },
      });
      await db.$executeRaw`
        UPDATE app.events SET status = 'completed', updated_at = clock_timestamp()
        WHERE id = ${id}
      `;
      await auditResult(db, job, {
        action: 'result.completed',
        actorUserId: null,
        reason: null,
        before: { status: 'calculating', revision: latest.revision, versionId },
        after: { status: 'completed', revision: latest.revision, versionId },
      });
      return id;
    });
  } catch (cause) {
    if (!job) throw cause;
    throw new SettlementError(
      job.id,
      job.versionId,
      'Result settlement failed',
      { cause },
    );
  }
}

export async function settleResults(
  log: Pick<FastifyBaseLogger, 'error'>,
  batchSize: number,
  stopping = () => false,
) {
  const failed = new Set<number>();
  while (!stopping()) {
    const visited = new Set(failed);
    let processed = false;
    while (!stopping()) {
      try {
        const eventId = await settleBatch(batchSize, visited);
        if (eventId === undefined) break;
        visited.add(eventId);
        processed = true;
      } catch (error) {
        if (!(error instanceof SettlementError)) throw error;
        visited.add(error.eventId);
        failed.add(error.eventId);
        log.error(
          { err: error, eventId: error.eventId, versionId: error.versionId },
          'Result settlement failed',
        );
      }
    }
    if (!processed) return;
  }
}

export function startSettlement(log: FastifyBaseLogger) {
  const { intervalMs, batchSize } = settlementConfig();
  let running: Promise<void> | undefined;
  let stopped = false;
  function poll() {
    running ??= settleResults(log, batchSize, () => stopped)
      .catch((err: unknown) =>
        log.error({ err }, 'Result settlement poll failed'),
      )
      .finally(() => {
        running = undefined;
      });
  }
  const timer = setInterval(poll, intervalMs).unref();
  poll();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
