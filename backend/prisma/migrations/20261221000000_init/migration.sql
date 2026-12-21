-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "app";

-- CreateTable
CREATE TABLE "app"."users" (
    "id" INTEGER GENERATED ALWAYS AS IDENTITY,
    "email" VARCHAR(254) NOT NULL,
    "display_name" VARCHAR(50) NOT NULL CHECK (length("display_name") >= 2),
    "password_hash" TEXT NOT NULL,
    "role" VARCHAR(16) NOT NULL DEFAULT 'user' CHECK ("role" IN ('user', 'moderator', 'admin')),
    "avatar_key" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."registration_requests" (
    "email" VARCHAR(254) NOT NULL,
    "display_name" VARCHAR(50) NOT NULL CHECK (length("display_name") >= 2),
    "password_hash" TEXT NOT NULL,
    "code_digest" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "attempts" SMALLINT NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 5),
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "registration_requests_pkey" PRIMARY KEY ("email")
);

-- CreateTable
CREATE TABLE "app"."sessions" (
    "id" UUID NOT NULL,
    "user_id" INTEGER NOT NULL,
    "refresh_token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."auth_attempts" (
    "id" BIGSERIAL NOT NULL,
    "bucket" TEXT NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "auth_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "app"."users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_display_name_key" ON "app"."users"("display_name");

-- CreateIndex
CREATE INDEX "registration_expiry" ON "app"."registration_requests"("expires_at");

-- CreateIndex
CREATE INDEX "sessions_user" ON "app"."sessions"("user_id");

-- CreateIndex
CREATE INDEX "attempts_bucket" ON "app"."auth_attempts"("bucket", "at");

-- CreateIndex
CREATE INDEX "attempts_time" ON "app"."auth_attempts"("at");

-- AddForeignKey
ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
