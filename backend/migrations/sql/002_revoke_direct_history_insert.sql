-- Prevent forged analysis_history inserts directly through Supabase Data API (PostgREST).
-- Writes must go strictly through FastAPI POST /api/history with an HMAC-signed analysis receipt.

BEGIN;

DROP POLICY IF EXISTS analysis_history_insert_own ON public.analysis_history;
REVOKE INSERT ON public.analysis_history FROM authenticated;

COMMIT;
