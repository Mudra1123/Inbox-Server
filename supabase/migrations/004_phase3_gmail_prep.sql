-- ============================================================================
-- Phase 3 Preparation: Gmail OAuth, Read-Only Email Management,
-- Historical Import Tracking (Jan 1 - Jun 30, 2026), and Concurrency-Safe
-- 5 GB Email Archive Storage Quota
-- Safe & idempotent incremental migration (does not modify Phase 1/2 data).
-- ============================================================================

-- 1. Extend emails table for BCC, archive size tracking, and unmatched state
ALTER TABLE public.emails
  ADD COLUMN IF NOT EXISTS bcc_emails text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS raw_size_bytes bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_matched boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_emails_is_matched ON public.emails(is_matched);

-- Prevent duplicate email attachments on sync retries
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_attachments_email_gmail_uniq
  ON public.email_attachments(email_id, gmail_attachment_id)
  WHERE gmail_attachment_id IS NOT NULL;

-- 2. Extend email_sync_history for Jan-Jun 2026 import progress, quotas, & retries
ALTER TABLE public.email_sync_history
  ADD COLUMN IF NOT EXISTS date_from date,
  ADD COLUMN IF NOT EXISTS date_to date,
  ADD COLUMN IF NOT EXISTS total_estimated integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS duplicates_skipped integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attachments_stored integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bytes_stored bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_page_token text,
  ADD COLUMN IF NOT EXISTS retry_of_id uuid REFERENCES public.email_sync_history(id) ON DELETE SET NULL;

-- 3. Server-side OAuth connection state & encrypted tokens (Admin-only via RLS)
CREATE TABLE IF NOT EXISTS public.gmail_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gmail_account_email text,
  status text NOT NULL DEFAULT 'Not Connected'
    CHECK (status IN ('Not Connected', 'Connected', 'Syncing', 'Error')),
  scope text NOT NULL DEFAULT 'https://www.googleapis.com/auth/gmail.readonly',
  encrypted_access_token text,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  connected_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  connected_at timestamptz,
  last_synced_at timestamptz,
  last_history_id text,
  last_error text,
  storage_quota_bytes bigint NOT NULL DEFAULT 5368709120, -- 5 GB (5 * 1024^3 bytes)
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_gmail_connections_updated_at ON public.gmail_connections;
CREATE TRIGGER trg_gmail_connections_updated_at
  BEFORE UPDATE ON public.gmail_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.gmail_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gmail_connections FROM anon;
GRANT ALL PRIVILEGES ON public.gmail_connections TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gmail_connections TO authenticated;

DROP POLICY IF EXISTS "Only admins can access gmail connections" ON public.gmail_connections;
CREATE POLICY "Only admins can access gmail connections"
  ON public.gmail_connections FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- 4. Atomic 5 GB Storage Quota Reservation Table (Admin/Backend only)
CREATE TABLE IF NOT EXISTS public.email_storage_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sync_run_id uuid REFERENCES public.email_sync_history(id) ON DELETE SET NULL,
  gmail_message_id text,
  reserved_bytes bigint NOT NULL CHECK (reserved_bytes >= 0),
  actual_bytes bigint CHECK (actual_bytes IS NULL OR actual_bytes >= 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'committed', 'released')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_storage_res_status
  ON public.email_storage_reservations(status, expires_at);

DROP TRIGGER IF EXISTS trg_email_storage_reservations_updated_at ON public.email_storage_reservations;
CREATE TRIGGER trg_email_storage_reservations_updated_at
  BEFORE UPDATE ON public.email_storage_reservations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.email_storage_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_storage_reservations FROM anon;
GRANT ALL PRIVILEGES ON public.email_storage_reservations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_storage_reservations TO authenticated;

DROP POLICY IF EXISTS "Only admins can access email storage reservations" ON public.email_storage_reservations;
CREATE POLICY "Only admins can access email storage reservations"
  ON public.email_storage_reservations FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- 5. Atomic PostgreSQL RPCs for concurrency-safe sync claim & 5 GB quota enforcement
DROP FUNCTION IF EXISTS public.claim_gmail_sync_lock(uuid);
CREATE OR REPLACE FUNCTION public.claim_gmail_sync_lock(
  p_connection_id uuid DEFAULT NULL,
  p_allow_error boolean DEFAULT false,
  p_stale_minutes integer DEFAULT 30
)
RETURNS TABLE (
  id uuid,
  gmail_account_email text,
  status text,
  storage_quota_bytes bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_id uuid;
  v_stale_mins integer := GREATEST(1, COALESCE(p_stale_minutes, 30));
BEGIN
  IF p_connection_id IS NOT NULL THEN
    v_target_id := p_connection_id;
  ELSE
    SELECT gc.id INTO v_target_id
    FROM public.gmail_connections gc
    ORDER BY gc.created_at DESC
    LIMIT 1;
  END IF;

  IF v_target_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.gmail_connections gc
  SET status = 'Syncing',
      last_error = NULL,
      updated_at = now()
  WHERE gc.id = v_target_id
    AND (
      gc.status = 'Connected'
      OR (p_allow_error AND gc.status = 'Error')
      OR (
        gc.status = 'Syncing'
        AND gc.updated_at < (now() - make_interval(mins => v_stale_mins))
      )
    )
  RETURNING gc.id, gc.gmail_account_email, gc.status, gc.storage_quota_bytes;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_email_archive_storage_usage(
  p_quota_bytes bigint DEFAULT NULL,
  p_include_project_docs boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quota bigint;
  v_email_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_reserved_bytes bigint := 0;
  v_project_bytes bigint := 0;
  v_used bigint := 0;
BEGIN
  SELECT COALESCE(
    p_quota_bytes,
    (SELECT gc.storage_quota_bytes FROM public.gmail_connections gc ORDER BY gc.created_at DESC LIMIT 1),
    5368709120
  ) INTO v_quota;

  SELECT COALESCE(SUM(raw_size_bytes), 0) INTO v_email_bytes FROM public.emails;
  SELECT COALESCE(SUM(size_bytes), 0) INTO v_att_bytes FROM public.email_attachments;
  SELECT COALESCE(SUM(reserved_bytes), 0) INTO v_reserved_bytes
  FROM public.email_storage_reservations
  WHERE status = 'reserved' AND expires_at > now();

  IF p_include_project_docs THEN
    SELECT COALESCE(SUM(size_bytes), 0) INTO v_project_bytes FROM public.project_documents;
  END IF;

  v_used := v_email_bytes + v_att_bytes + v_reserved_bytes + v_project_bytes;

  RETURN jsonb_build_object(
    'quota_bytes', v_quota,
    'email_archive_bytes', v_email_bytes,
    'attachment_bytes', v_att_bytes,
    'reserved_bytes', v_reserved_bytes,
    'project_documents_bytes', v_project_bytes,
    'project_documents_excluded', NOT p_include_project_docs,
    'used_bytes', v_used,
    'available_bytes', GREATEST(0, v_quota - v_used)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_email_storage_quota(
  p_bytes bigint,
  p_sync_run_id uuid DEFAULT NULL,
  p_gmail_message_id text DEFAULT NULL,
  p_quota_bytes bigint DEFAULT NULL,
  p_include_project_docs boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quota bigint;
  v_email_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_reserved_bytes bigint := 0;
  v_project_bytes bigint := 0;
  v_used bigint := 0;
  v_required bigint := GREATEST(0, COALESCE(p_bytes, 0));
  v_res_id uuid;
BEGIN
  -- Serialize all concurrent quota reservations across sessions
  PERFORM pg_advisory_xact_lock(hashtext('email_archive_storage_quota'));

  -- Expire abandoned reservations
  UPDATE public.email_storage_reservations
  SET status = 'released'
  WHERE status = 'reserved' AND expires_at <= now();

  SELECT COALESCE(
    p_quota_bytes,
    (SELECT gc.storage_quota_bytes FROM public.gmail_connections gc ORDER BY gc.created_at DESC LIMIT 1),
    5368709120
  ) INTO v_quota;

  SELECT COALESCE(SUM(raw_size_bytes), 0) INTO v_email_bytes FROM public.emails;
  SELECT COALESCE(SUM(size_bytes), 0) INTO v_att_bytes FROM public.email_attachments;
  SELECT COALESCE(SUM(reserved_bytes), 0) INTO v_reserved_bytes
  FROM public.email_storage_reservations
  WHERE status = 'reserved';

  IF p_include_project_docs THEN
    SELECT COALESCE(SUM(size_bytes), 0) INTO v_project_bytes FROM public.project_documents;
  END IF;

  v_used := v_email_bytes + v_att_bytes + v_reserved_bytes + v_project_bytes;

  IF (v_used + v_required) > v_quota THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reservation_id', NULL,
      'used_bytes', v_used,
      'quota_bytes', v_quota,
      'available_bytes', GREATEST(0, v_quota - v_used),
      'requested_bytes', v_required
    );
  END IF;

  INSERT INTO public.email_storage_reservations (
    sync_run_id,
    gmail_message_id,
    reserved_bytes,
    status
  )
  VALUES (
    p_sync_run_id,
    p_gmail_message_id,
    v_required,
    'reserved'
  )
  RETURNING id INTO v_res_id;

  RETURN jsonb_build_object(
    'allowed', true,
    'reservation_id', v_res_id,
    'used_bytes', v_used + v_required,
    'quota_bytes', v_quota,
    'available_bytes', GREATEST(0, v_quota - (v_used + v_required)),
    'requested_bytes', v_required
  );
END;
$$;

DROP FUNCTION IF EXISTS public.commit_email_storage_reservation(uuid, bigint);
DROP FUNCTION IF EXISTS public.reserve_email_storage_delta(uuid, bigint, bigint, boolean);

CREATE OR REPLACE FUNCTION public.reserve_email_storage_delta(
  p_reservation_id uuid,
  p_additional_bytes bigint,
  p_quota_bytes bigint DEFAULT NULL,
  p_include_project_docs boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quota bigint;
  v_email_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_reserved_bytes bigint := 0;
  v_project_bytes bigint := 0;
  v_used bigint := 0;
  v_delta bigint := GREATEST(0, COALESCE(p_additional_bytes, 0));
  v_res public.email_storage_reservations%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_archive_storage_quota'));

  UPDATE public.email_storage_reservations
  SET status = 'released'
  WHERE status = 'reserved' AND expires_at <= now();

  SELECT * INTO v_res
  FROM public.email_storage_reservations
  WHERE id = p_reservation_id
  FOR UPDATE;

  IF NOT FOUND OR v_res.status <> 'reserved' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reservation_id', p_reservation_id,
      'error', 'Storage reservation is not active'
    );
  END IF;

  SELECT COALESCE(
    p_quota_bytes,
    (SELECT gc.storage_quota_bytes FROM public.gmail_connections gc ORDER BY gc.created_at DESC LIMIT 1),
    5368709120
  ) INTO v_quota;

  SELECT COALESCE(SUM(raw_size_bytes), 0) INTO v_email_bytes FROM public.emails;
  SELECT COALESCE(SUM(size_bytes), 0) INTO v_att_bytes FROM public.email_attachments;
  SELECT COALESCE(SUM(reserved_bytes), 0) INTO v_reserved_bytes
  FROM public.email_storage_reservations
  WHERE status = 'reserved';

  IF p_include_project_docs THEN
    SELECT COALESCE(SUM(size_bytes), 0) INTO v_project_bytes FROM public.project_documents;
  END IF;

  v_used := v_email_bytes + v_att_bytes + v_reserved_bytes + v_project_bytes;

  IF v_delta > 0 AND (v_used + v_delta) > v_quota THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reservation_id', p_reservation_id,
      'reserved_bytes', v_res.reserved_bytes,
      'used_bytes', v_used,
      'quota_bytes', v_quota,
      'available_bytes', GREATEST(0, v_quota - v_used),
      'requested_bytes', v_delta
    );
  END IF;

  IF v_delta > 0 THEN
    UPDATE public.email_storage_reservations
    SET reserved_bytes = reserved_bytes + v_delta
    WHERE id = p_reservation_id
    RETURNING * INTO v_res;
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'reservation_id', p_reservation_id,
    'reserved_bytes', v_res.reserved_bytes,
    'used_bytes', v_used + v_delta,
    'quota_bytes', v_quota,
    'available_bytes', GREATEST(0, v_quota - (v_used + v_delta)),
    'requested_bytes', v_delta
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.commit_email_storage_reservation(
  p_reservation_id uuid,
  p_actual_bytes bigint,
  p_quota_bytes bigint DEFAULT NULL,
  p_include_project_docs boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res public.email_storage_reservations%ROWTYPE;
  v_actual bigint := GREATEST(0, COALESCE(p_actual_bytes, 0));
  v_quota bigint;
  v_email_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_other_reserved bigint := 0;
  v_project_bytes bigint := 0;
  v_recorded_for_msg bigint := 0;
  v_unrecorded_actual bigint := 0;
  v_total_after_commit bigint := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_archive_storage_quota'));

  SELECT * INTO v_res
  FROM public.email_storage_reservations
  WHERE id = p_reservation_id
  FOR UPDATE;

  IF NOT FOUND OR v_res.status <> 'reserved' THEN
    RAISE EXCEPTION 'Storage reservation % cannot be committed (status: %)',
      p_reservation_id, COALESCE(v_res.status, 'missing')
      USING ERRCODE = 'P0001';
  END IF;

  IF v_actual > v_res.reserved_bytes THEN
    RAISE EXCEPTION 'Actual size (% bytes) exceeds reserved quota (% bytes) for reservation %',
      v_actual, v_res.reserved_bytes, p_reservation_id
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(
    p_quota_bytes,
    (SELECT gc.storage_quota_bytes FROM public.gmail_connections gc ORDER BY gc.created_at DESC LIMIT 1),
    5368709120
  ) INTO v_quota;

  SELECT COALESCE(SUM(raw_size_bytes), 0) INTO v_email_bytes FROM public.emails;
  SELECT COALESCE(SUM(size_bytes), 0) INTO v_att_bytes FROM public.email_attachments;
  SELECT COALESCE(SUM(reserved_bytes), 0) INTO v_other_reserved
  FROM public.email_storage_reservations
  WHERE status = 'reserved'
    AND id <> p_reservation_id
    AND expires_at > now();

  IF p_include_project_docs THEN
    SELECT COALESCE(SUM(size_bytes), 0) INTO v_project_bytes FROM public.project_documents;
  END IF;

  IF v_res.gmail_message_id IS NOT NULL THEN
    SELECT COALESCE(e.raw_size_bytes, 0) + COALESCE(
      (SELECT SUM(ea.size_bytes) FROM public.email_attachments ea WHERE ea.email_id = e.id),
      0
    )
    INTO v_recorded_for_msg
    FROM public.emails e
    WHERE e.gmail_message_id = v_res.gmail_message_id;
  END IF;

  v_recorded_for_msg := COALESCE(v_recorded_for_msg, 0);
  v_unrecorded_actual := GREATEST(0, v_actual - v_recorded_for_msg);
  v_total_after_commit := v_email_bytes + v_att_bytes + v_other_reserved + v_project_bytes + v_unrecorded_actual;

  IF v_total_after_commit > v_quota THEN
    RAISE EXCEPTION 'Email archive storage quota (% bytes) exceeded on commit (projected % bytes)',
      v_quota, v_total_after_commit
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.email_storage_reservations
  SET status = 'committed',
      actual_bytes = v_actual
  WHERE id = p_reservation_id
    AND status = 'reserved';
END;
$$;

CREATE OR REPLACE FUNCTION public.release_email_storage_reservation(
  p_reservation_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_archive_storage_quota'));
  UPDATE public.email_storage_reservations
  SET status = 'released'
  WHERE id = p_reservation_id
    AND status = 'reserved';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_gmail_sync_lock(uuid, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_gmail_sync_lock(uuid, boolean, integer) TO service_role;

REVOKE ALL ON FUNCTION public.get_email_archive_storage_usage(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_email_archive_storage_usage(bigint, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reserve_email_storage_quota(bigint, uuid, text, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_email_storage_quota(bigint, uuid, text, bigint, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_email_storage_delta(uuid, bigint, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_email_storage_delta(uuid, bigint, bigint, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.commit_email_storage_reservation(uuid, bigint, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_email_storage_reservation(uuid, bigint, bigint, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.release_email_storage_reservation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_email_storage_reservation(uuid) TO service_role;

-- 6. Private Storage Bucket for Gmail Email Attachments & Archives (5 GB quota)
--    Kept separate from project-documents so project docs do not count against email quota.
--    Note: Migration 005 narrows email-archives SELECT to per-employee email isolation.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES (
  'email-archives',
  'email-archives',
  false,
  26214400 -- 25 MB max per individual attachment
)
ON CONFLICT (id) DO UPDATE
  SET public = false;

DROP POLICY IF EXISTS "Active company users can read email archives" ON storage.objects;
DROP POLICY IF EXISTS "Authorized company users can read email archives" ON storage.objects;
CREATE POLICY "Authorized company users can read email archives"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (bucket_id = 'email-archives' AND public.is_admin_user());

DROP POLICY IF EXISTS "Admins can write email archives" ON storage.objects;
CREATE POLICY "Admins can write email archives"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'email-archives' AND public.is_admin_user());

DROP POLICY IF EXISTS "Admins can delete email archives" ON storage.objects;
CREATE POLICY "Admins can delete email archives"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'email-archives' AND public.is_admin_user());
