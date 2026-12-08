-- 028: sign-in, token refresh and mobile-number lockout counters, kept in the database so they
-- hold across server restarts and across serverless instances (Vercel).
--
-- * One row per limited key. The key is an HMAC-SHA256 made by the server (a prefix such as
--   "login:" plus a hash of the IP or mobile number), so no IP, email or phone is stored.
-- * gympulse_rate_limit_hit counts one attempt in a single statement (INSERT ... ON CONFLICT DO
--   UPDATE ... RETURNING), so two attempts at the same moment always count as two.
-- * Expired rows are removed by the daily maintenance run (gympulse_purge_rate_limit_hits).
-- * Server only: RLS on with no policies, and only the service role may run the functions.

CREATE TABLE IF NOT EXISTS public.rate_limit_hits (
    key text PRIMARY KEY,
    hits integer NOT NULL,
    expires_at timestamptz NOT NULL,
    CONSTRAINT rate_limit_hits_key_length CHECK (char_length(key) BETWEEN 1 AND 200)
);

CREATE INDEX IF NOT EXISTS rate_limit_hits_expires_at_idx ON public.rate_limit_hits (expires_at);

ALTER TABLE public.rate_limit_hits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_hits FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_hits TO service_role;

-- Counts one attempt for p_key and returns the count in the current window and when it ends.
-- A window starts at the first attempt and lasts p_window_seconds (as express-rate-limit's memory
-- store did). With p_lock_after set, the attempt that reaches that count also moves the end to
-- p_lock_seconds from now (the mobile-number lockout: 5 tries, then 15 minutes locked).
CREATE OR REPLACE FUNCTION public.gympulse_rate_limit_hit(
    p_key text,
    p_window_seconds integer,
    p_lock_after integer DEFAULT NULL,
    p_lock_seconds integer DEFAULT NULL
)
RETURNS TABLE (hits integer, reset_at timestamptz)
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
    INSERT INTO public.rate_limit_hits AS r (key, hits, expires_at)
    VALUES (p_key, 1, now() + make_interval(secs => p_window_seconds))
    ON CONFLICT (key) DO UPDATE SET
        hits = CASE WHEN r.expires_at <= now() THEN 1 ELSE r.hits + 1 END,
        expires_at = CASE
            WHEN r.expires_at <= now() THEN now() + make_interval(secs => p_window_seconds)
            WHEN p_lock_after IS NOT NULL AND r.hits + 1 = p_lock_after THEN now() + make_interval(secs => p_lock_seconds)
            ELSE r.expires_at
        END
    RETURNING r.hits, r.expires_at;
$$;

-- Deletes rows whose window has ended; returns how many. Safe to run at any time, twice or at once.
CREATE OR REPLACE FUNCTION public.gympulse_purge_rate_limit_hits()
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
    WITH gone AS (DELETE FROM public.rate_limit_hits WHERE expires_at <= now() RETURNING 1)
    SELECT count(*)::integer FROM gone;
$$;

REVOKE ALL ON FUNCTION public.gympulse_rate_limit_hit(text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gympulse_purge_rate_limit_hits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gympulse_rate_limit_hit(text, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.gympulse_purge_rate_limit_hits() TO service_role;
