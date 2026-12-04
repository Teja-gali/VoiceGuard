BEGIN;

CREATE TABLE alembic_version (
    version_num VARCHAR(32) NOT NULL, 
    CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);

-- Running upgrade  -> 20261201_0001

CREATE TABLE public.profiles (
    id UUID NOT NULL, 
    full_name VARCHAR(150), 
    avatar_url TEXT, 
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
    CONSTRAINT pk_profiles PRIMARY KEY (id), 
    CONSTRAINT fk_profiles_id_auth_users FOREIGN KEY(id) REFERENCES auth.users (id) ON DELETE CASCADE
);

CREATE TABLE public.analysis_history (
    id UUID DEFAULT gen_random_uuid() NOT NULL, 
    user_id UUID NOT NULL, 
    analysis_type VARCHAR(32) NOT NULL, 
    analysis_result VARCHAR(64) NOT NULL, 
    risk_assessment VARCHAR(32), 
    audio_metadata JSONB DEFAULT '{}'::jsonb NOT NULL, 
    raw_scores JSONB DEFAULT '{}'::jsonb NOT NULL, 
    model_versions JSONB DEFAULT '{}'::jsonb NOT NULL, 
    processing_time_ms DOUBLE PRECISION NOT NULL, 
    detailed_result JSONB DEFAULT '{}'::jsonb NOT NULL, 
    dedup_hash VARCHAR(64), 
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
    CONSTRAINT pk_analysis_history PRIMARY KEY (id), 
    CONSTRAINT ck_analysis_history_type CHECK (analysis_type IN ('detection', 'speaker_verification', 'combined')), 
    CONSTRAINT ck_analysis_history_risk CHECK (risk_assessment IS NULL OR risk_assessment IN ('low', 'medium', 'high', 'untrusted_reference')), 
    CONSTRAINT ck_analysis_history_proc_time_nonneg CHECK (processing_time_ms >= 0), 
    CONSTRAINT fk_analysis_history_user_id_auth_users FOREIGN KEY(user_id) REFERENCES auth.users (id) ON DELETE CASCADE
);

CREATE INDEX ix_analysis_history_user_created_at ON public.analysis_history (user_id, created_at DESC);

CREATE INDEX ix_analysis_history_user_type_created_at ON public.analysis_history (user_id, analysis_type, created_at DESC);

CREATE UNIQUE INDEX uq_analysis_history_user_type_dedup ON public.analysis_history (user_id, analysis_type, dedup_hash) WHERE dedup_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION public.set_profiles_updated_at()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $$
        BEGIN
            NEW.updated_at = now();
            RETURN NEW;
        END;
        $$;

        CREATE TRIGGER trg_profiles_updated_at
        BEFORE UPDATE ON public.profiles
        FOR EACH ROW
        EXECUTE FUNCTION public.set_profiles_updated_at();;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.analysis_history ENABLE ROW LEVEL SECURITY;

        REVOKE ALL ON public.profiles FROM PUBLIC, anon;
        REVOKE ALL ON public.analysis_history FROM PUBLIC, anon;

        GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
        GRANT SELECT, INSERT, DELETE ON public.analysis_history TO authenticated;

        CREATE POLICY profiles_select_own
            ON public.profiles
            FOR SELECT
            TO authenticated
            USING ((SELECT auth.uid()) = id);

        CREATE POLICY profiles_insert_own
            ON public.profiles
            FOR INSERT
            TO authenticated
            WITH CHECK ((SELECT auth.uid()) = id);

        CREATE POLICY profiles_update_own
            ON public.profiles
            FOR UPDATE
            TO authenticated
            USING ((SELECT auth.uid()) = id)
            WITH CHECK ((SELECT auth.uid()) = id);

        CREATE POLICY analysis_history_select_own
            ON public.analysis_history
            FOR SELECT
            TO authenticated
            USING ((SELECT auth.uid()) = user_id);

        CREATE POLICY analysis_history_insert_own
            ON public.analysis_history
            FOR INSERT
            TO authenticated
            WITH CHECK ((SELECT auth.uid()) = user_id);

        CREATE POLICY analysis_history_delete_own
            ON public.analysis_history
            FOR DELETE
            TO authenticated
            USING ((SELECT auth.uid()) = user_id);;

INSERT INTO alembic_version (version_num) VALUES ('20261201_0001') RETURNING alembic_version.version_num;

COMMIT;

