BEGIN;

CREATE TABLE app.forecasts (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES app.users(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  event_id INTEGER NOT NULL REFERENCES app.events(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  outcome_id INTEGER NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT forecasts_event_id_outcome_id_fkey FOREIGN KEY (event_id, outcome_id)
    REFERENCES app.outcomes(event_id, id) ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX forecasts_user_event_key ON app.forecasts(user_id, event_id);
CREATE INDEX forecasts_event_outcome ON app.forecasts(event_id, outcome_id);

COMMIT;
