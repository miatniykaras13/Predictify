BEGIN;

CREATE UNIQUE INDEX forecasts_event_id_id_key ON app.forecasts (event_id, id);
CREATE INDEX forecasts_user_history ON app.forecasts (user_id, updated_at DESC, id DESC);

CREATE TABLE app.result_versions (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id integer NOT NULL REFERENCES app.events (id) ON DELETE RESTRICT,
    outcome_id integer NOT NULL,
    UNIQUE (event_id, id),
    FOREIGN KEY (event_id, outcome_id)
        REFERENCES app.forecast_results (event_id, outcome_id) ON DELETE RESTRICT
);

CREATE TABLE app.result_revisions (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id integer NOT NULL REFERENCES app.events (id) ON DELETE RESTRICT,
    revision integer NOT NULL CHECK (revision > 0),
    kind text NOT NULL CHECK (kind IN ('confirm', 'correct', 'edit', 'cancel')),
    actor_user_id integer NOT NULL REFERENCES app.users (id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    version_id integer,
    explanation text,
    source text,
    reason text,
    UNIQUE (event_id, revision),
    FOREIGN KEY (event_id, version_id)
        REFERENCES app.result_versions (event_id, id) ON DELETE RESTRICT,
    CONSTRAINT result_revisions_fields_check CHECK (
        (explanation IS NULL OR explanation ~ '[^[:space:]]')
        AND (source IS NULL OR source ~ '[^[:space:]]')
        AND (reason IS NULL OR reason ~ '[^[:space:]]')
        AND (
            (kind = 'cancel' AND version_id IS NULL AND explanation IS NULL AND source IS NULL AND reason IS NOT NULL)
            OR (kind <> 'cancel' AND version_id IS NOT NULL AND explanation IS NOT NULL AND source IS NOT NULL
                AND (reason IS NULL) = (kind = 'confirm'))
        )
    )
);

CREATE TABLE app.forecast_awards (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id integer NOT NULL,
    version_id integer NOT NULL,
    forecast_id integer NOT NULL,
    points integer NOT NULL CHECK (points = 0 OR points BETWEEN 100 AND 1000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (version_id, forecast_id),
    FOREIGN KEY (event_id, version_id)
        REFERENCES app.result_versions (event_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (event_id, forecast_id)
        REFERENCES app.forecasts (event_id, id) ON DELETE RESTRICT
);

ALTER TABLE app.events
    ADD COLUMN current_version_id integer,
    ADD UNIQUE (id, current_version_id),
    ADD CONSTRAINT events_id_current_version_id_fkey FOREIGN KEY (id, current_version_id)
        REFERENCES app.result_versions (event_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT events_current_version_check CHECK (
        (current_version_id IS NOT NULL) = (status IN ('calculating', 'completed'))
    );

CREATE INDEX events_calculating_updated_id ON app.events (updated_at, id) WHERE status = 'calculating';

COMMIT;
