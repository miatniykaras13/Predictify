CREATE TABLE "app"."forecast_results" (
    "event_id" INTEGER NOT NULL,
    "outcome_id" INTEGER NOT NULL,
    "vote_count" INTEGER NOT NULL CHECK ("vote_count" >= 0),
    "applied_coefficient" DECIMAL(4, 2) NOT NULL CHECK ("applied_coefficient" BETWEEN 1 AND 10),
    CONSTRAINT "forecast_results_pkey" PRIMARY KEY ("event_id", "outcome_id"),
    CONSTRAINT "forecast_results_event_id_outcome_id_fkey"
        FOREIGN KEY ("event_id", "outcome_id") REFERENCES "app"."outcomes" ("event_id", "id")
        ON DELETE CASCADE ON UPDATE NO ACTION
);
