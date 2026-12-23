-- Minimal events and event_outcomes for forecasts (#15).
-- Owned by #11 in the long run: category, author and draft fields are added there.

-- CreateTable
CREATE TABLE "app"."events" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "status" VARCHAR(16) NOT NULL DEFAULT 'draft'
        CHECK ("status" IN ('draft', 'open', 'awaiting_result', 'calculating', 'completed', 'cancelled')),
    "question" TEXT,
    "closes_at" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."event_outcomes" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "event_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL CHECK (length(btrim("name")) > 0),
    "position" INTEGER NOT NULL CHECK ("position" >= 1),

    CONSTRAINT "event_outcomes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."forecasts" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "user_id" INTEGER NOT NULL,
    "event_id" INTEGER NOT NULL,
    "outcome_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "forecasts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_outcomes_event_position_uq" ON "app"."event_outcomes"("event_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "event_outcomes_event_name_uq" ON "app"."event_outcomes"(lower(btrim("name")), "event_id");

-- CreateIndex: target of the composite foreign key from forecasts; prevents picking an outcome of another event
CREATE UNIQUE INDEX "event_outcomes_event_id_uq" ON "app"."event_outcomes"("event_id", "id");

-- CreateIndex: at most one forecast per user and event
CREATE UNIQUE INDEX "forecasts_event_user_uq" ON "app"."forecasts"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "forecasts_outcome" ON "app"."forecasts"("event_id", "outcome_id");

-- AddForeignKey
ALTER TABLE "app"."event_outcomes" ADD CONSTRAINT "event_outcomes_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "app"."forecasts" ADD CONSTRAINT "forecasts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey: the composite key guarantees that the outcome belongs to the same event
ALTER TABLE "app"."forecasts" ADD CONSTRAINT "forecasts_event_outcome_fkey" FOREIGN KEY ("event_id", "outcome_id") REFERENCES "app"."event_outcomes"("event_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
