-- Phase 13D safe additive schema migration (preserves existing users and records).
-- Adds categories, titles, re-analysis lineage, private report snapshots, feedback,
-- user preferences, and user activity with strict PostgreSQL RLS and least-privilege grants.

ALTER TABLE public.analysis_history
    ADD COLUMN IF NOT EXISTS analysis_category VARCHAR(32) NOT NULL DEFAULT 'quick_analysis',
    ADD COLUMN IF NOT EXISTS title VARCHAR(180),
    ADD COLUMN IF NOT EXISTS parent_analysis_id UUID REFERENCES public.analysis_history(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS has_report BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.analysis_history
SET analysis_category = CASE
    WHEN analysis_type = 'combined' THEN 'combined_analysis'
    WHEN analysis_type = 'speaker_verification' THEN 'audio_comparison'
    ELSE 'quick_analysis'
END;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ck_analysis_history_category'
    ) THEN
        ALTER TABLE public.analysis_history
            ADD CONSTRAINT ck_analysis_history_category
            CHECK (analysis_category IN ('quick_analysis', 'audio_comparison', 'combined_analysis'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_analysis_history_user_category_created_at
    ON public.analysis_history (user_id, analysis_category, created_at DESC);

GRANT UPDATE (title, has_report) ON public.analysis_history TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'analysis_history' AND policyname = 'analysis_history_update_own'
    ) THEN
        CREATE POLICY analysis_history_update_own
            ON public.analysis_history
            FOR UPDATE
            TO authenticated
            USING ((SELECT auth.uid()) = user_id)
            WITH CHECK ((SELECT auth.uid()) = user_id);
    END IF;
END $$;

-- Private versioned report snapshots
CREATE TABLE IF NOT EXISTS public.reports (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    analysis_id UUID NULL,
    report_code VARCHAR(64) NOT NULL,
    title VARCHAR(180) NOT NULL,
    analysis_category VARCHAR(32) NOT NULL,
    analysis_result VARCHAR(64) NOT NULL,
    version INTEGER DEFAULT 1 NOT NULL,
    is_favorite BOOLEAN DEFAULT FALSE NOT NULL,
    download_count INTEGER DEFAULT 1 NOT NULL,
    snapshot_payload JSONB DEFAULT '{}'::jsonb NOT NULL,
    estimated_size_bytes INTEGER DEFAULT 0 NOT NULL,
    dedup_key VARCHAR(64) NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_reports PRIMARY KEY (id),
    CONSTRAINT fk_reports_user_id_auth_users FOREIGN KEY(user_id) REFERENCES auth.users (id) ON DELETE CASCADE,
    CONSTRAINT fk_reports_analysis_id FOREIGN KEY(analysis_id) REFERENCES public.analysis_history (id) ON DELETE SET NULL,
    CONSTRAINT ck_reports_category CHECK (analysis_category IN ('quick_analysis', 'audio_comparison', 'combined_analysis')),
    CONSTRAINT ck_reports_version_pos CHECK (version >= 1),
    CONSTRAINT ck_reports_downloads_nonneg CHECK (download_count >= 0)
);

CREATE INDEX IF NOT EXISTS ix_reports_user_created_at ON public.reports (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_reports_user_category_created_at ON public.reports (user_id, analysis_category, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reports_user_dedup_key ON public.reports (user_id, dedup_key) WHERE dedup_key IS NOT NULL;

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reports FROM PUBLIC, anon;
GRANT SELECT, UPDATE, DELETE ON public.reports TO authenticated;
REVOKE INSERT ON public.reports FROM authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='reports' AND policyname='reports_select_own') THEN
        CREATE POLICY reports_select_own ON public.reports FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='reports' AND policyname='reports_update_own') THEN
        CREATE POLICY reports_update_own ON public.reports FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='reports' AND policyname='reports_delete_own') THEN
        CREATE POLICY reports_delete_own ON public.reports FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);
    END IF;
END $$;

-- Result feedback (strictly separate from immutable AI predictions)
CREATE TABLE IF NOT EXISTS public.analysis_feedback (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    analysis_id UUID NOT NULL,
    feedback_choice VARCHAR(32) NOT NULL,
    expected_label VARCHAR(48) NULL,
    comment TEXT NULL,
    model_version VARCHAR(160) NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_analysis_feedback PRIMARY KEY (id),
    CONSTRAINT fk_feedback_user_id_auth_users FOREIGN KEY(user_id) REFERENCES auth.users (id) ON DELETE CASCADE,
    CONSTRAINT fk_feedback_analysis_id FOREIGN KEY(analysis_id) REFERENCES public.analysis_history (id) ON DELETE CASCADE,
    CONSTRAINT ck_feedback_choice CHECK (feedback_choice IN ('correct', 'incorrect', 'not_sure')),
    CONSTRAINT ck_feedback_expected_label CHECK (expected_label IS NULL OR expected_label IN ('human_voice', 'ai_generated_voice', 'same_speaker', 'different_speaker', 'not_sure')),
    CONSTRAINT uq_feedback_user_analysis UNIQUE (user_id, analysis_id)
);

ALTER TABLE public.analysis_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.analysis_feedback FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.analysis_feedback TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='analysis_feedback' AND policyname='feedback_own_all') THEN
        CREATE POLICY feedback_own_all ON public.analysis_feedback FOR ALL TO authenticated
            USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
    END IF;
END $$;

-- User privacy & appearance preferences
CREATE TABLE IF NOT EXISTS public.user_preferences (
    user_id UUID NOT NULL,
    auto_save_analyses BOOLEAN DEFAULT TRUE NOT NULL,
    auto_save_reports BOOLEAN DEFAULT TRUE NOT NULL,
    background_animations BOOLEAN DEFAULT TRUE NOT NULL,
    reduced_motion BOOLEAN DEFAULT FALSE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_user_preferences PRIMARY KEY (user_id),
    CONSTRAINT fk_user_preferences_user_id_auth_users FOREIGN KEY(user_id) REFERENCES auth.users (id) ON DELETE CASCADE
);

ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_preferences FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_preferences TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_preferences' AND policyname='preferences_own_all') THEN
        CREATE POLICY preferences_own_all ON public.user_preferences FOR ALL TO authenticated
            USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
    END IF;
END $$;

-- User workspace activity audit events
CREATE TABLE IF NOT EXISTS public.user_activity (
    id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    event_type VARCHAR(64) NOT NULL,
    analysis_id UUID NULL,
    report_id UUID NULL,
    summary VARCHAR(280) NOT NULL,
    metadata_json JSONB DEFAULT '{}'::jsonb NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_user_activity PRIMARY KEY (id),
    CONSTRAINT fk_user_activity_user_id_auth_users FOREIGN KEY(user_id) REFERENCES auth.users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_user_activity_user_created_at ON public.user_activity (user_id, created_at DESC);

ALTER TABLE public.user_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_activity FROM PUBLIC, anon;
GRANT SELECT, DELETE ON public.user_activity TO authenticated;
REVOKE INSERT ON public.user_activity FROM authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_activity' AND policyname='activity_select_own') THEN
        CREATE POLICY activity_select_own ON public.user_activity FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='user_activity' AND policyname='activity_delete_own') THEN
        CREATE POLICY activity_delete_own ON public.user_activity FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);
    END IF;
END $$;
