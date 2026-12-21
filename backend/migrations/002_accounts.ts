import type { MigrationBuilder } from 'node-pg-migrate';

export function up(pgm: MigrationBuilder) {
  pgm.sql(`
CREATE TABLE app.users (
 id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 email varchar(254) NOT NULL UNIQUE,
 display_name varchar(50) NOT NULL UNIQUE CHECK(length(display_name)>=2),
 password_hash text NOT NULL,
 role varchar(16) NOT NULL DEFAULT 'user' CHECK(role IN ('user','moderator','admin')),
 avatar_key varchar(255),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE app.registration_requests (
 email varchar(254) PRIMARY KEY,
 display_name varchar(50) NOT NULL CHECK(length(display_name)>=2),
 password_hash text NOT NULL,
 code_digest text NOT NULL,
 expires_at timestamptz NOT NULL,
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 sent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX registration_expiry ON app.registration_requests(expires_at);
CREATE TABLE app.sessions (
 id uuid PRIMARY KEY,
 user_id integer NOT NULL REFERENCES app.users(id),
 refresh_token_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz
);
CREATE INDEX sessions_user ON app.sessions(user_id);
CREATE TABLE app.auth_attempts (
 bucket text NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX attempts_bucket ON app.auth_attempts(bucket,at);
CREATE INDEX attempts_time ON app.auth_attempts(at);
`);
}
export function down(pgm: MigrationBuilder) {
  pgm.sql(
    'DROP TABLE app.auth_attempts, app.sessions, app.registration_requests, app.users',
  );
}
