-- Phase 16 additive migration: server-side persistent anonymous guest trial quota.
-- Stores ONLY hashed opaque identifiers, completion count, and concurrency lock state.
-- Zero raw audio, filenames, voiceprints, analysis results, or PII are ever stored.
-- Direct Supabase Data API access is revoked from PUBLIC, anon, and authenticated roles;
-- only FastAPI's privileged PostgreSQL connection accesses this table.

CREATE TABLE IF NOT EXISTS public.guest_trials (
    guest_id_hash       CHAR(64) PRIMARY KEY,
    ip_hash             CHAR(64) NULL,
    completed_count     INTEGER NOT NULL DEFAULT 0,
    in_flight_count     INTEGER NOT NULL DEFAULT 0,
    reserved_at         TIMESTAMP WITH TIME ZONE NULL,
    last_endpoint       VARCHAR(32) NULL,
    created_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT ck_guest_trials_completed_nonneg CHECK (completed_count >= 0),
    CONSTRAINT ck_guest_trials_inflight_nonneg  CHECK (in_flight_count >= 0),
    CONSTRAINT ck_guest_trials_max_completed    CHECK (completed_count <= 2),
    CONSTRAINT ck_guest_trials_endpoint CHECK (
        last_endpoint IS NULL OR last_endpoint IN ('detection', 'speaker_verification', 'combined')
    )
);

CREATE INDEX IF NOT EXISTS ix_guest_trials_ip_hash_updated_at
    ON public.guest_trials (ip_hash, updated_at DESC);

ALTER TABLE public.guest_trials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guest_trials FROM PUBLIC, anon, authenticated;
