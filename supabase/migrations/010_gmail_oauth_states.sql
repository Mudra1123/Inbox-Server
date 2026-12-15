-- ============================================================================
-- Migration 010 (PROPOSED): Persistent Single-Use Gmail OAuth State Store
--
-- GOAL:
--   Replace process-local in-memory OAuth state nonces with PostgreSQL-backed
--   single-use nonce storage so Google OAuth start/callback verification works
--   reliably across Vercel Serverless Function instances and cold starts.
--
-- SECURITY:
--   - Strictly service_role-only (`PUBLIC`, `anon`, `authenticated` revoked).
--   - `consume_gmail_oauth_state` performs an atomic single-use UPDATE
--     verifying nonce, bound user_id, unconsumed state, and expiry.
--
-- IMPORTANT:
--   - Do NOT execute automatically without user approval.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.gmail_oauth_states (
  nonce text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gmail_oauth_states_expires_at
  ON public.gmail_oauth_states(expires_at);

ALTER TABLE public.gmail_oauth_states ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.gmail_oauth_states FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON public.gmail_oauth_states TO service_role;

CREATE OR REPLACE FUNCTION public.consume_gmail_oauth_state(
  p_nonce text,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_consumed_nonce text;
BEGIN
  IF p_nonce IS NULL OR p_user_id IS NULL THEN
    RETURN false;
  END IF;

  -- Prune expired OAuth state records opportunistically
  DELETE FROM public.gmail_oauth_states
  WHERE expires_at <= now();

  -- Atomically consume the state token exactly once for the bound user
  UPDATE public.gmail_oauth_states
  SET consumed_at = now()
  WHERE nonce = p_nonce
    AND user_id = p_user_id
    AND consumed_at IS NULL
    AND expires_at > now()
  RETURNING nonce INTO v_consumed_nonce;

  RETURN v_consumed_nonce IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_gmail_oauth_state(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_gmail_oauth_state(text, uuid) TO service_role;
