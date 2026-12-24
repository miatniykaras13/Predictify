import { requireAdmin, requireCategoryAccess } from '../../access.js';
import type { Actor } from '../../auth/sessions.js';
import { conflict, invalid, notFound } from './errors.js';
import { auditResult } from './audit.js';
import type { ResultCommand } from './schemas.js';
import type { Db, LockedEvent } from './type.js';

const auditActions = {
  confirm: 'result.confirmed',
  correct: 'result.corrected',
  edit: 'result.edited',
  cancel: 'event.cancelled',
};

export async function applyResultCommand(
  db: Db,
  actor: Actor,
  id: number,
  command: ResultCommand,
) {
  const [event] = await db.$queryRaw<LockedEvent[]>`
    SELECT id, author_id AS "authorId", category_id AS "categoryId", status,
           closed_at AS "closedAt", current_version_id AS "currentVersionId"
    FROM app.events WHERE id = ${id} FOR UPDATE
  `;
  if (
    !event ||
    (event.status === 'draft' &&
      actor.role !== 'admin' &&
      (actor.role !== 'moderator' ||
        actor.userId !== event.authorId ||
        !actor.categoryIds.includes(event.categoryId)))
  )
    throw notFound();

  const { kind, input } = command;
  if (
    kind === 'correct' ||
    kind === 'edit' ||
    (kind === 'cancel' && event.status === 'completed')
  )
    requireAdmin(actor);
  else requireCategoryAccess(actor, event.categoryId);

  const latest = await db.resultRevision.findFirst({
    where: { eventId: id },
    orderBy: { revision: 'desc' },
    include: { version: { select: { outcomeId: true } } },
  });
  const revision = latest?.revision ?? 0;
  const canTransition =
    kind === 'confirm'
      ? event.status === 'awaiting_result'
      : kind === 'cancel'
        ? ['open', 'awaiting_result', 'completed'].includes(event.status)
        : event.status === 'completed';
  if (
    !canTransition ||
    event.status !== input.expectedStatus ||
    revision !== input.expectedRevision
  )
    throw conflict('Состояние события изменилось. Обновите карточку.');

  const [clock] = await db.$queryRaw<
    { now: Date; beforeDeadline: boolean | null }[]
  >`
    SELECT clock.now, clock.now < closes_at AS "beforeDeadline"
    FROM app.events CROSS JOIN (SELECT clock_timestamp() AS now) clock
    WHERE id = ${id}
  `;
  if (!clock) throw new Error('Missing clock reading for locked event');

  let closedAt = event.closedAt;
  let versionId = event.currentVersionId;
  let outcomeId = latest?.version?.outcomeId ?? null;
  let status = event.status;
  let explanation = latest?.explanation ?? null;
  let source = latest?.source ?? null;
  if (command.kind === 'cancel') {
    if (event.status === 'open') {
      if (!clock.beforeDeadline)
        throw conflict('Срок приёма прогнозов истёк. Дождитесь закрытия.');
      closedAt = clock.now;
    }
    status = 'cancelled';
    versionId = outcomeId = explanation = source = null;
  } else if (command.kind === 'edit') {
    explanation = command.input.explanation ?? explanation;
    source = command.input.source ?? source;
    if (explanation === latest?.explanation && source === latest.source)
      throw invalid('Измените объяснение или источник.');
  } else {
    ({ outcomeId, explanation, source } = command.input);
    if (outcomeId === latest?.version?.outcomeId)
      throw invalid('Выберите другой исход.');
    const snapshot = await db.forecastResult.findUnique({
      where: { eventId_outcomeId: { eventId: id, outcomeId } },
      select: { outcomeId: true },
    });
    if (!snapshot) throw invalid('Выберите исход из снимка этого события.');
    ({ id: versionId } = await db.resultVersion.create({
      data: { eventId: id, outcomeId },
    }));
    status = 'calculating';
  }

  const reason = 'reason' in input ? input.reason : null;
  await db.resultRevision.create({
    data: {
      eventId: id,
      revision: revision + 1,
      kind,
      actorUserId: actor.userId,
      versionId,
      explanation,
      source,
      reason,
    },
  });
  await db.event.update({
    where: { id },
    data: {
      status,
      currentVersionId: versionId,
      ...(event.status === 'open' && { closedAt }),
      updatedAt: clock.now,
    },
  });
  await auditResult(db, event, {
    action: auditActions[kind],
    actorUserId: actor.userId,
    reason,
    before: {
      status: event.status,
      revision,
      versionId: event.currentVersionId,
      outcomeId: latest?.version?.outcomeId ?? null,
      explanation: latest?.explanation ?? null,
      source: latest?.source ?? null,
      reason: latest?.reason ?? null,
      closedAt: event.closedAt?.toISOString() ?? null,
    },
    after: {
      status,
      revision: revision + 1,
      versionId,
      outcomeId,
      explanation,
      source,
      reason,
      closedAt: closedAt?.toISOString() ?? null,
    },
  });
}
