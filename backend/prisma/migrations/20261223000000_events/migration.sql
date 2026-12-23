-- CreateTable
CREATE TABLE "app"."categories" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "name" VARCHAR(200) NOT NULL CHECK (length(btrim("name")) > 0),
    "normalized_name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."events" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "author_id" INTEGER NOT NULL,
    "category_id" INTEGER NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'open', 'awaiting_result', 'calculating', 'completed', 'cancelled')),
    "question" TEXT,
    "description" TEXT,
    "clarification" TEXT,
    "criteria" TEXT,
    "verification_source" TEXT,
    "closes_at" TIMESTAMPTZ(6),
    "expected_result_at" TIMESTAMPTZ(6),
    "image_key" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "published_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),

    CONSTRAINT "events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "events_dates_check" CHECK ("closes_at" IS NULL OR "expected_result_at" IS NULL OR "closes_at" <= "expected_result_at")
);

-- CreateTable
CREATE TABLE "app"."outcomes" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "event_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL CHECK (length(btrim("name")) > 0),
    "normalized_name" TEXT NOT NULL,
    "position" INTEGER NOT NULL CHECK ("position" >= 1),

    CONSTRAINT "outcomes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."audit_logs" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "actor_user_id" INTEGER,
    "action" VARCHAR(64) NOT NULL,
    "target_type" VARCHAR(32) NOT NULL,
    "target_id" INTEGER NOT NULL,
    "category_id" INTEGER,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "categories_normalized_name_key" ON "app"."categories"("normalized_name");

-- CreateIndex
CREATE INDEX "events_category_status_published" ON "app"."events"("category_id", "status", "published_at");
CREATE INDEX "events_open_closes" ON "app"."events"("status", "closes_at");

-- CreateIndex
CREATE UNIQUE INDEX "outcomes_event_position_key" ON "app"."outcomes"("event_id", "position");
CREATE UNIQUE INDEX "outcomes_event_name_key" ON "app"."outcomes"("event_id", "normalized_name");
CREATE UNIQUE INDEX "outcomes_event_id_key" ON "app"."outcomes"("event_id", "id");

-- CreateIndex
CREATE INDEX "audit_target" ON "app"."audit_logs"("target_type", "target_id", "occurred_at");
CREATE INDEX "audit_category" ON "app"."audit_logs"("category_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "app"."events" ADD CONSTRAINT "events_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "app"."users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "app"."events" ADD CONSTRAINT "events_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "app"."categories"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "app"."outcomes" ADD CONSTRAINT "outcomes_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
