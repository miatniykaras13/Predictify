BEGIN;

ALTER TABLE app.categories
  ADD CONSTRAINT categories_canonical_name CHECK (
    name = btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))
    AND normalized_name = lower(name COLLATE "und-x-icu")
  );

ALTER TABLE app.outcomes
  ADD CONSTRAINT outcomes_canonical_name CHECK (
    name = btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))
    AND normalized_name = lower(name COLLATE "und-x-icu")
  );

ALTER TABLE app.events
  DROP CONSTRAINT events_category_id_fkey,
  ADD CONSTRAINT events_category_id_fkey FOREIGN KEY (category_id)
    REFERENCES app.categories(id) ON DELETE RESTRICT;

COMMIT;
