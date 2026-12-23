CREATE TABLE app.password_recovery (
 user_id INTEGER PRIMARY KEY REFERENCES app.users(id) ON DELETE CASCADE,
 code_digest TEXT NOT NULL,
 attempts SMALLINT NOT NULL DEFAULT 0,
 expires_at TIMESTAMPTZ(6) NOT NULL
);
CREATE INDEX recovery_expiry ON app.password_recovery(expires_at);
