-- ============================================================================
-- Migration 014 (PROPOSED): Employee Provisioning, Unified Clients & Leads,
-- Dedicated Auth Rate Limiting, and Least-Privilege PostgreSQL RLS
--
-- GOAL:
--   1. Extend public.users with Portal IDs, personal/recovery email, first-login
--      password-change enforcement, and onboarding metadata.
--   2. Add service_role-only public.employee_credential_deliveries for hashed
--      single-use, expiring password-setup tokens and delivery audit tracking.
--   3. Add dedicated public.auth_rate_limit_hits and service_role-only RPCs
--      (check_auth_rate_limit, record_auth_failure, clear_auth_failures), kept
--      strictly separate from 011's mail_rate_limit_hits.
--   4. Unify Clients & Leads onto canonical public.clients, add follow_ups.item_type,
--      safely migrate unmatched leads (including LD-1001 & LD-1002) without
--      duplicates or data loss, and record recoverable mapping metadata in
--      public.lead_to_client_migration_map.
--   5. Replace temporary Migration 009 common-user RLS with strict Admin vs
--      Employee least-privilege policies, protecting PII columns, revoking
--      reassigned records immediately, and keeping 010/011 compatibility intact.
--
-- IMPORTANT:
--   - Does NOT modify migrations 001–011.
--   - Does NOT modify existing users, mailboxes, or enable external email sending.
--   - Do NOT execute automatically against live Supabase without explicit approval.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. public.users Provisioning & Onboarding Extensions
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS portal_id text,
  ADD COLUMN IF NOT EXISTS personal_email text,
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS temp_password_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS password_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz,
  ADD COLUMN IF NOT EXISTS provisioned_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.normalize_user_provisioning_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email IS NOT NULL THEN
    NEW.email := LOWER(TRIM(NEW.email));
  END IF;

  NEW.portal_id := NULLIF(LOWER(TRIM(NEW.portal_id)), '');
  NEW.personal_email := NULLIF(LOWER(TRIM(NEW.personal_email)), '');

  -- Defense-in-depth: block non-service_role authenticated callers from modifying
  -- protected privilege, assignment, or onboarding columns directly.
  IF TG_OP = 'UPDATE' AND current_setting('role', true) = 'authenticated' THEN
    IF NOT public.is_admin_user() THEN
      IF NEW.role IS DISTINCT FROM OLD.role
        OR NEW.is_active IS DISTINCT FROM OLD.is_active
        OR NEW.portal_id IS DISTINCT FROM OLD.portal_id
        OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
        OR NEW.provisioned_by IS DISTINCT FROM OLD.provisioned_by THEN
        RAISE EXCEPTION 'Insufficient privileges to modify protected account fields.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_user_provisioning_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_users_normalize_provisioning ON public.users;
CREATE TRIGGER trg_users_normalize_provisioning
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.normalize_user_provisioning_fields();

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_portal_id_format_chk;
ALTER TABLE public.users
  ADD CONSTRAINT users_portal_id_format_chk
  CHECK (portal_id IS NULL OR portal_id ~ '^[a-z0-9][a-z0-9._-]{2,31}$');

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_personal_email_distinct_chk;
ALTER TABLE public.users
  ADD CONSTRAINT users_personal_email_distinct_chk
  CHECK (personal_email IS NULL OR LOWER(personal_email) <> LOWER(email));

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_portal_id_lower_uniq
  ON public.users (LOWER(portal_id))
  WHERE portal_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_personal_email_lower
  ON public.users (LOWER(personal_email))
  WHERE personal_email IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Hashed Single-Use Setup Token & Credential Delivery Metadata Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_credential_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_personal_email text NOT NULL,
  portal_id text,
  portal_url text,
  delivery_type text NOT NULL DEFAULT 'welcome_setup_link'
    CHECK (delivery_type IN ('welcome_setup_link', 'password_reset_link')),
  provider text NOT NULL DEFAULT 'disabled'
    CHECK (provider IN ('disabled', 'pending_provider', 'smtp', 'resend', 'postmark')),
  status text NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval', 'queued', 'sent', 'failed', 'consumed', 'superseded', 'expired')),
  token_hash text UNIQUE,
  expires_at timestamptz NOT NULL,
  processing_started_at timestamptz,
  consumed_at timestamptz,
  superseded_at timestamptz,
  sent_at timestamptz,
  error_message text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emp_cred_deliv_user_created
  ON public.employee_credential_deliveries(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_emp_cred_deliv_expires_at
  ON public.employee_credential_deliveries(expires_at)
  WHERE consumed_at IS NULL AND superseded_at IS NULL;

DROP TRIGGER IF EXISTS trg_emp_cred_deliveries_updated_at ON public.employee_credential_deliveries;
CREATE TRIGGER trg_emp_cred_deliveries_updated_at
  BEFORE UPDATE ON public.employee_credential_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.employee_credential_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.employee_credential_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON public.employee_credential_deliveries TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Dedicated Authentication Rate Limiting (Separate from 011 mail rate limit)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.auth_rate_limit_hits (
  bucket_key text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limit_locked_until
  ON public.auth_rate_limit_hits(locked_until)
  WHERE locked_until IS NOT NULL;

ALTER TABLE public.auth_rate_limit_hits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auth_rate_limit_hits FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON public.auth_rate_limit_hits TO service_role;

CREATE OR REPLACE FUNCTION public.check_auth_rate_limit(
  p_ip_bucket_key text,
  p_id_bucket_key text,
  p_max_ip_requests integer DEFAULT 20,
  p_window_seconds integer DEFAULT 900
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => GREATEST(1, COALESCE(p_window_seconds, 900)));
  v_max integer := GREATEST(1, COALESCE(p_max_ip_requests, 20));
  v_id_locked_until timestamptz;
  v_ip_row public.auth_rate_limit_hits%ROWTYPE;
  v_retry integer := 0;
BEGIN
  IF p_ip_bucket_key IS NULL OR char_length(TRIM(p_ip_bucket_key)) = 0 THEN
    RAISE EXCEPTION 'IP rate limit bucket key is required' USING ERRCODE = '22023';
  END IF;

  IF p_id_bucket_key IS NOT NULL AND char_length(TRIM(p_id_bucket_key)) > 0 THEN
    SELECT locked_until
    INTO v_id_locked_until
    FROM public.auth_rate_limit_hits
    WHERE bucket_key = TRIM(p_id_bucket_key);

    IF v_id_locked_until IS NOT NULL AND v_id_locked_until > v_now THEN
      v_retry := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_id_locked_until - v_now)))::integer);
      RETURN jsonb_build_object(
        'allowed', false,
        'retry_after_seconds', v_retry
      );
    END IF;
  END IF;

  INSERT INTO public.auth_rate_limit_hits AS h (
    bucket_key,
    window_started_at,
    request_count,
    failure_count,
    updated_at
  )
  VALUES (
    TRIM(p_ip_bucket_key),
    v_now,
    1,
    0,
    v_now
  )
  ON CONFLICT (bucket_key) DO UPDATE
    SET window_started_at = CASE
          WHEN (v_now - h.window_started_at) >= v_window THEN v_now
          ELSE h.window_started_at
        END,
        request_count = CASE
          WHEN (v_now - h.window_started_at) >= v_window THEN 1
          ELSE h.request_count + 1
        END,
        updated_at = v_now
  RETURNING * INTO v_ip_row;

  IF v_ip_row.request_count > v_max THEN
    v_retry := GREATEST(
      1,
      CEIL(EXTRACT(EPOCH FROM ((v_ip_row.window_started_at + v_window) - v_now)))::integer
    );
    RETURN jsonb_build_object(
      'allowed', false,
      'retry_after_seconds', v_retry
    );
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'retry_after_seconds', 0
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_auth_failure(
  p_bucket_key text,
  p_max_failures integer DEFAULT 5,
  p_window_seconds integer DEFAULT 900,
  p_lockout_seconds integer DEFAULT 900
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => GREATEST(1, COALESCE(p_window_seconds, 900)));
  v_lockout interval := make_interval(secs => GREATEST(1, COALESCE(p_lockout_seconds, 900)));
  v_max_failures integer := GREATEST(1, COALESCE(p_max_failures, 5));
  v_row public.auth_rate_limit_hits%ROWTYPE;
BEGIN
  IF p_bucket_key IS NULL OR char_length(TRIM(p_bucket_key)) = 0 THEN
    RAISE EXCEPTION 'Auth failure bucket key is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.auth_rate_limit_hits AS h (
    bucket_key,
    window_started_at,
    request_count,
    failure_count,
    locked_until,
    updated_at
  )
  VALUES (
    TRIM(p_bucket_key),
    v_now,
    0,
    1,
    CASE WHEN v_max_failures <= 1 THEN v_now + v_lockout ELSE NULL END,
    v_now
  )
  ON CONFLICT (bucket_key) DO UPDATE
    SET window_started_at = CASE
          WHEN (h.locked_until IS NOT NULL AND h.locked_until <= v_now)
            OR (v_now - h.window_started_at) >= v_window THEN v_now
          ELSE h.window_started_at
        END,
        failure_count = CASE
          WHEN (h.locked_until IS NOT NULL AND h.locked_until <= v_now)
            OR (v_now - h.window_started_at) >= v_window THEN 1
          ELSE h.failure_count + 1
        END,
        locked_until = CASE
          WHEN (
            CASE
              WHEN (h.locked_until IS NOT NULL AND h.locked_until <= v_now)
                OR (v_now - h.window_started_at) >= v_window THEN 1
              ELSE h.failure_count + 1
            END
          ) >= v_max_failures THEN GREATEST(COALESCE(h.locked_until, v_now), v_now + v_lockout)
          WHEN h.locked_until IS NOT NULL AND h.locked_until <= v_now THEN NULL
          ELSE h.locked_until
        END,
        updated_at = v_now
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'failure_count', v_row.failure_count,
    'locked_until', v_row.locked_until
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_auth_failures(p_bucket_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_bucket_key IS NULL OR char_length(TRIM(p_bucket_key)) = 0 THEN
    RETURN;
  END IF;

  DELETE FROM public.auth_rate_limit_hits
  WHERE bucket_key = TRIM(p_bucket_key);
END;
$$;

REVOKE ALL ON FUNCTION public.check_auth_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_auth_rate_limit(text, text, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.record_auth_failure(text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_auth_failure(text, integer, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.clear_auth_failures(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_auth_failures(text) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Unified Clients & Leads Schema + Non-Destructive Lead Migration
-- ----------------------------------------------------------------------------
ALTER TABLE public.follow_ups
  ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'follow_up';

ALTER TABLE public.follow_ups DROP CONSTRAINT IF EXISTS follow_ups_item_type_check;
ALTER TABLE public.follow_ups
  ADD CONSTRAINT follow_ups_item_type_check
  CHECK (item_type IN ('follow_up', 'task', 'meeting_follow_up'));

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS lead_source text DEFAULT 'Inbound Inquiry',
  ADD COLUMN IF NOT EXISTS estimated_value numeric(12,2),
  ADD COLUMN IF NOT EXISTS follow_up_date date,
  ADD COLUMN IF NOT EXISTS legacy_lead_id uuid UNIQUE REFERENCES public.leads(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS legacy_lead_code text;

ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_estimated_value_nonneg_chk;
ALTER TABLE public.clients
  ADD CONSTRAINT clients_estimated_value_nonneg_chk
  CHECK (estimated_value IS NULL OR estimated_value >= 0);

-- Safely drop any prior status check constraint on public.clients (regardless of auto-name)
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'clients'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~* '\mstatus\M'
  LOOP
    EXECUTE format('ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.clients
  ADD CONSTRAINT clients_status_check
  CHECK (status IN (
    'New Lead',
    'Lead',
    'Contacted',
    'Interested',
    'Negotiation',
    'Converted',
    'Active',
    'Inactive',
    'Archived'
  ));

CREATE INDEX IF NOT EXISTS idx_clients_follow_up_date
  ON public.clients(follow_up_date)
  WHERE follow_up_date IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.lead_to_client_migration_map (
  lead_id uuid PRIMARY KEY REFERENCES public.leads(id) ON DELETE CASCADE,
  lead_code text NOT NULL,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  client_code text NOT NULL,
  migration_action text NOT NULL
    CHECK (migration_action IN ('already_converted', 'matched_existing_email', 'inserted_client')),
  original_lead_status text NOT NULL,
  original_converted_client_id uuid,
  original_converted_at timestamptz,
  migrated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.lead_to_client_migration_map ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_to_client_migration_map FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON public.lead_to_client_migration_map TO service_role;

-- Non-destructively link or migrate all historical/unmatched leads (e.g. LD-1001, LD-1002)
-- into canonical public.clients while preserving original public.leads rows and rollback mapping.
DO $$
DECLARE
  v_lead record;
  v_client_id uuid;
  v_client_code text;
  v_norm_email text;
  v_norm_alt_email text;
  v_mapped_status text;
  v_action text;
BEGIN
  FOR v_lead IN
    SELECT *
    FROM public.leads
    ORDER BY created_at ASC, id ASC
  LOOP
    -- Skip leads already recorded in the migration map (safe idempotency)
    IF EXISTS (SELECT 1 FROM public.lead_to_client_migration_map m WHERE m.lead_id = v_lead.id) THEN
      CONTINUE;
    END IF;

    v_norm_email := LOWER(TRIM(v_lead.email));
    v_norm_alt_email := NULLIF(LOWER(TRIM(v_lead.alternative_email)), '');
    v_client_id := NULL;
    v_client_code := NULL;

    -- Case A: Lead already points to a converted client
    IF v_lead.converted_client_id IS NOT NULL THEN
      SELECT id, client_code
      INTO v_client_id, v_client_code
      FROM public.clients
      WHERE id = v_lead.converted_client_id
      LIMIT 1;

      IF v_client_id IS NOT NULL THEN
        v_action := 'already_converted';
        UPDATE public.clients
        SET legacy_lead_id = COALESCE(legacy_lead_id, v_lead.id),
            legacy_lead_code = COALESCE(legacy_lead_code, v_lead.lead_code),
            lead_source = COALESCE(lead_source, v_lead.source),
            estimated_value = COALESCE(estimated_value, v_lead.estimated_value),
            follow_up_date = COALESCE(follow_up_date, v_lead.follow_up_date)
        WHERE id = v_client_id;
      END IF;
    END IF;

    -- Case B: Unmatched lead shares primary or alternative email with an existing canonical client
    IF v_client_id IS NULL THEN
      SELECT id, client_code
      INTO v_client_id, v_client_code
      FROM public.clients c
      WHERE LOWER(TRIM(c.email)) = v_norm_email
         OR (c.alternative_email IS NOT NULL AND TRIM(c.alternative_email) <> '' AND LOWER(TRIM(c.alternative_email)) = v_norm_email)
         OR (
           v_norm_alt_email IS NOT NULL
           AND (
             LOWER(TRIM(c.email)) = v_norm_alt_email
             OR (c.alternative_email IS NOT NULL AND TRIM(c.alternative_email) <> '' AND LOWER(TRIM(c.alternative_email)) = v_norm_alt_email)
           )
         )
      ORDER BY c.created_at ASC
      LIMIT 1;

      IF v_client_id IS NOT NULL THEN
        v_action := 'matched_existing_email';
        UPDATE public.clients
        SET legacy_lead_id = COALESCE(legacy_lead_id, v_lead.id),
            legacy_lead_code = COALESCE(legacy_lead_code, v_lead.lead_code),
            lead_source = COALESCE(lead_source, v_lead.source),
            estimated_value = COALESCE(estimated_value, v_lead.estimated_value),
            follow_up_date = COALESCE(follow_up_date, v_lead.follow_up_date),
            internal_notes = CASE
              WHEN COALESCE(TRIM(internal_notes), '') = '' THEN v_lead.communication_notes
              ELSE internal_notes
            END
        WHERE id = v_client_id;

        UPDATE public.leads
        SET converted_client_id = v_client_id,
            converted_at = COALESCE(converted_at, now()),
            status = CASE
              WHEN status IN ('Converted', 'Active Client') THEN status
              ELSE 'Converted'
            END
        WHERE id = v_lead.id;
      END IF;
    END IF;

    -- Case C: Genuinely unmatched lead (e.g. LD-1001, LD-1002) -> create canonical public.clients row
    IF v_client_id IS NULL THEN
      v_action := 'inserted_client';
      v_mapped_status := CASE v_lead.status
        WHEN 'Active Client' THEN 'Active'
        ELSE v_lead.status
      END;

      INSERT INTO public.clients (
        name,
        company_name,
        email,
        alternative_email,
        country,
        city,
        phone,
        company_address,
        client_type,
        status,
        lead_source,
        estimated_value,
        follow_up_date,
        date_added,
        assigned_employee_id,
        internal_notes,
        is_demo,
        created_by,
        legacy_lead_id,
        legacy_lead_code,
        created_at
      )
      VALUES (
        v_lead.contact_name,
        v_lead.company_name,
        v_norm_email,
        CASE
          WHEN v_norm_alt_email IS NOT NULL AND v_norm_alt_email <> v_norm_email THEN v_norm_alt_email
          ELSE NULL
        END,
        COALESCE(NULLIF(TRIM(v_lead.country), ''), 'Canada'),
        v_lead.city,
        v_lead.phone,
        v_lead.company_address,
        COALESCE(NULLIF(TRIM(v_lead.client_type), ''), 'Corporate'),
        v_mapped_status,
        v_lead.source,
        v_lead.estimated_value,
        v_lead.follow_up_date,
        COALESCE(v_lead.date_added, CURRENT_DATE),
        v_lead.assigned_employee_id,
        v_lead.communication_notes,
        COALESCE(v_lead.is_demo, false),
        v_lead.created_by,
        v_lead.id,
        v_lead.lead_code,
        v_lead.created_at
      )
      RETURNING id, client_code INTO v_client_id, v_client_code;

      UPDATE public.leads
      SET converted_client_id = v_client_id,
          converted_at = COALESCE(converted_at, now()),
          status = 'Converted'
      WHERE id = v_lead.id;
    END IF;

    INSERT INTO public.lead_to_client_migration_map (
      lead_id,
      lead_code,
      client_id,
      client_code,
      migration_action,
      original_lead_status,
      original_converted_client_id,
      original_converted_at
    )
    VALUES (
      v_lead.id,
      v_lead.lead_code,
      v_client_id,
      v_client_code,
      v_action,
      v_lead.status,
      v_lead.converted_client_id,
      v_lead.converted_at
    );
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Least-Privilege Security Helpers (SECURITY DEFINER SET search_path = public)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND u.role = 'admin'
      AND COALESCE(u.must_change_password, false) = false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_company_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND u.role IN ('admin', 'employee')
      AND COALESCE(u.must_change_password, false) = false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_valid_internal_assignee(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NULL OR EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = p_user_id
      AND u.is_active = true
      AND u.role IN ('admin', 'employee')
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_client(p_client_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND COALESCE(u.must_change_password, false) = false
      AND (
        u.role = 'admin'
        OR (
          u.role = 'employee'
          AND EXISTS (
            SELECT 1
            FROM public.clients c
            WHERE c.id = p_client_id
              AND c.assigned_employee_id = auth.uid()
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_lead(p_lead_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND COALESCE(u.must_change_password, false) = false
      AND (
        u.role = 'admin'
        OR (
          u.role = 'employee'
          AND EXISTS (
            SELECT 1
            FROM public.leads l
            WHERE l.id = p_lead_id
              AND l.assigned_employee_id = auth.uid()
          )
        )
      )
  );
$$;

-- Strict post-reassignment isolation: removed p.created_by fallback so reassigned
-- projects & linked documents/emails immediately vanish for former owners.
CREATE OR REPLACE FUNCTION public.can_access_project(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND COALESCE(u.must_change_password, false) = false
      AND (
        u.role = 'admin'
        OR (
          u.role = 'employee'
          AND EXISTS (
            SELECT 1
            FROM public.projects p
            LEFT JOIN public.clients c ON c.id = p.client_id
            WHERE p.id = p_project_id
              AND (
                p.assigned_employee_id = auth.uid()
                OR c.assigned_employee_id = auth.uid()
              )
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_project_documents(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.can_access_project(p_project_id);
$$;

CREATE OR REPLACE FUNCTION public.can_access_storage_project_document(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project_id_text text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_admin_user() THEN
    RETURN true;
  END IF;

  IF NOT public.is_active_company_user() THEN
    RETURN false;
  END IF;

  IF p_object_name IS NULL OR position('..' in p_object_name) > 0 THEN
    RETURN false;
  END IF;

  IF p_object_name !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$' THEN
    RETURN false;
  END IF;

  v_project_id_text := split_part(p_object_name, '/', 1);
  RETURN public.can_access_project_documents(v_project_id_text::uuid);
END;
$$;

CREATE OR REPLACE FUNCTION public.can_access_email(p_email_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND COALESCE(u.must_change_password, false) = false
      AND (
        u.role = 'admin'
        OR (
          u.role = 'employee'
          AND EXISTS (
            SELECT 1
            FROM public.emails e
            LEFT JOIN public.clients c ON c.id = e.client_id
            WHERE e.id = p_email_id
              AND e.client_id IS NOT NULL
              AND (
                c.assigned_employee_id = auth.uid()
                OR EXISTS (
                  SELECT 1
                  FROM public.project_email_links pel
                  JOIN public.projects p ON p.id = pel.project_id
                  WHERE pel.conversation_id = e.conversation_id
                    AND p.client_id = e.client_id
                    AND public.can_access_project_documents(pel.project_id)
                )
              )
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND COALESCE(u.must_change_password, false) = false
      AND (
        u.role = 'admin'
        OR (
          u.role = 'employee'
          AND (
            EXISTS (
              SELECT 1
              FROM public.emails e
              WHERE e.conversation_id = p_conversation_id
                AND public.can_access_email(e.id)
            )
            OR EXISTS (
              SELECT 1
              FROM public.conversations cv
              LEFT JOIN public.clients c ON c.id = cv.client_id
              WHERE cv.id = p_conversation_id
                AND cv.client_id IS NOT NULL
                AND (
                  c.assigned_employee_id = auth.uid()
                  OR EXISTS (
                    SELECT 1
                    FROM public.project_email_links pel
                    JOIN public.projects p ON p.id = pel.project_id
                    WHERE pel.conversation_id = cv.id
                      AND p.client_id = cv.client_id
                      AND public.can_access_project_documents(pel.project_id)
                  )
                )
            )
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_email_archive_object(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email_id_text text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_admin_user() THEN
    RETURN true;
  END IF;

  IF NOT public.is_active_company_user() THEN
    RETURN false;
  END IF;

  IF p_object_name IS NULL OR position('..' in p_object_name) > 0 THEN
    RETURN false;
  END IF;

  IF p_object_name !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$' THEN
    RETURN false;
  END IF;

  v_email_id_text := split_part(p_object_name, '/', 1);
  RETURN public.can_access_email(v_email_id_text::uuid);
END;
$$;

CREATE OR REPLACE FUNCTION public.can_manage_project_email_link(
  p_project_id uuid,
  p_conversation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND (
      public.is_admin_user()
      OR (
        public.is_active_company_user()
        AND EXISTS (
          SELECT 1
          FROM public.projects p
          JOIN public.conversations cv ON cv.id = p_conversation_id
          WHERE p.id = p_project_id
            AND p.client_id IS NOT NULL
            AND cv.client_id IS NOT NULL
            AND p.client_id = cv.client_id
            AND public.can_access_project_documents(p.id)
            AND public.can_access_conversation(cv.id)
        )
      )
    );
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
  IF auth.uid() IS NOT NULL AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Administrator access required to view company email archive storage usage.'
      USING ERRCODE = '42501';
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

CREATE OR REPLACE FUNCTION public.client_protected_fields_unchanged(
  p_client_id uuid,
  p_assigned_employee_id uuid,
  p_created_by uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.clients c
    WHERE c.id = p_client_id
      AND c.assigned_employee_id IS NOT DISTINCT FROM p_assigned_employee_id
      AND c.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

CREATE OR REPLACE FUNCTION public.lead_protected_fields_unchanged(
  p_lead_id uuid,
  p_assigned_employee_id uuid,
  p_created_by uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.leads l
    WHERE l.id = p_lead_id
      AND l.assigned_employee_id IS NOT DISTINCT FROM p_assigned_employee_id
      AND l.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

CREATE OR REPLACE FUNCTION public.project_protected_fields_unchanged(
  p_project_id uuid,
  p_client_id uuid,
  p_assigned_employee_id uuid,
  p_created_by uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.projects p
    WHERE p.id = p_project_id
      AND p.client_id IS NOT DISTINCT FROM p_client_id
      AND p.assigned_employee_id IS NOT DISTINCT FROM p_assigned_employee_id
      AND p.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

CREATE OR REPLACE FUNCTION public.communication_log_protected_fields_unchanged(
  p_comm_id uuid,
  p_client_id uuid,
  p_project_id uuid,
  p_employee_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.communication_logs cm
    WHERE cm.id = p_comm_id
      AND cm.client_id IS NOT DISTINCT FROM p_client_id
      AND cm.project_id IS NOT DISTINCT FROM p_project_id
      AND cm.employee_id IS NOT DISTINCT FROM p_employee_id
  );
$$;

CREATE OR REPLACE FUNCTION public.follow_up_protected_fields_unchanged(
  p_follow_up_id uuid,
  p_client_id uuid,
  p_project_id uuid,
  p_assigned_employee_id uuid,
  p_created_by uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.follow_ups f
    WHERE f.id = p_follow_up_id
      AND f.client_id IS NOT DISTINCT FROM p_client_id
      AND f.project_id IS NOT DISTINCT FROM p_project_id
      AND f.assigned_employee_id IS NOT DISTINCT FROM p_assigned_employee_id
      AND f.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

-- ----------------------------------------------------------------------------
-- 6. Clean Table Privileges & Least-Privilege RLS Policies
-- ----------------------------------------------------------------------------
-- Reset any lingering historical policies across CRM & Gmail tables (leaving
-- Migration 011 internal mail tables & Migration 010 OAuth states untouched).
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'users',
        'clients',
        'leads',
        'projects',
        'project_updates',
        'project_documents',
        'project_email_links',
        'communication_logs',
        'follow_ups',
        'conversations',
        'emails',
        'email_attachments',
        'activity_logs',
        'email_sync_history',
        'gmail_connections',
        'email_storage_reservations'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  END LOOP;
END $$;

-- 6a. Table & sequence privileges
REVOKE ALL ON public.users, public.clients, public.leads, public.projects,
  public.project_updates, public.project_documents, public.project_email_links,
  public.communication_logs, public.follow_ups, public.conversations,
  public.emails, public.email_attachments, public.activity_logs,
  public.email_sync_history, public.gmail_connections,
  public.email_storage_reservations
FROM PUBLIC, anon, authenticated;

-- public.users: column-scoped SELECT only for authenticated (hides personal_email,
-- portal_id, must_change_password, temp_password_expires_at, last_login_at).
-- All mutations run via service_role on the backend API.
GRANT SELECT (
  id,
  email,
  full_name,
  role,
  job_title,
  avatar_initials,
  is_active,
  created_at,
  updated_at
) ON public.users TO authenticated;
GRANT ALL PRIVILEGES ON public.users TO service_role;

-- CRM tables
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.clients, public.leads, public.projects,
  public.project_documents
TO authenticated;

GRANT SELECT, INSERT, DELETE ON public.project_email_links TO authenticated;
GRANT SELECT, INSERT ON public.project_updates TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.communication_logs, public.follow_ups TO authenticated;

-- Gmail archival tables (Admin updates matching; employees read matched only; service_role ingests/deletes)
GRANT SELECT, UPDATE ON public.conversations, public.emails TO authenticated;
GRANT SELECT ON public.email_attachments, public.email_sync_history TO authenticated;

-- Activity logs (append-only for active users; read Admin-only)
GRANT SELECT, INSERT ON public.activity_logs TO authenticated;

-- Gmail connection safe status columns (Admin SELECT only; encrypted OAuth tokens service_role-only)
GRANT SELECT (
  id,
  gmail_account_email,
  status,
  scope,
  connected_by,
  connected_at,
  last_synced_at,
  last_history_id,
  last_error,
  storage_quota_bytes,
  created_at,
  updated_at
) ON public.gmail_connections TO authenticated;

GRANT ALL PRIVILEGES ON
  public.clients, public.leads, public.projects, public.project_updates,
  public.project_documents, public.project_email_links,
  public.communication_logs, public.follow_ups, public.conversations,
  public.emails, public.email_attachments, public.activity_logs,
  public.email_sync_history, public.gmail_connections,
  public.email_storage_reservations
TO service_role;

-- Sequences for CL-, LD-, PRJ- codes
REVOKE ALL ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq FROM PUBLIC, anon;
GRANT USAGE, SELECT ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq TO authenticated, service_role;

-- 6b. public.users policy
CREATE POLICY "Active company users can view safe team directory"
  ON public.users FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

-- 6c. public.clients policies
CREATE POLICY "Authorized company users can view clients"
  ON public.clients FOR SELECT
  TO authenticated
  USING (public.can_access_client(id));

CREATE POLICY "Authorized company users can create clients"
  ON public.clients FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND assigned_employee_id = auth.uid()
      AND created_by = auth.uid()
    )
  );

CREATE POLICY "Authorized company users can update clients"
  ON public.clients FOR UPDATE
  TO authenticated
  USING (public.can_access_client(id))
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND assigned_employee_id = auth.uid()
      AND public.client_protected_fields_unchanged(id, assigned_employee_id, created_by)
    )
  );

CREATE POLICY "Only admins can delete clients"
  ON public.clients FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 6d. public.leads policies
CREATE POLICY "Authorized company users can view leads"
  ON public.leads FOR SELECT
  TO authenticated
  USING (public.can_access_lead(id));

CREATE POLICY "Authorized company users can create leads"
  ON public.leads FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND assigned_employee_id = auth.uid()
      AND (created_by IS NULL OR created_by = auth.uid())
    )
  );

CREATE POLICY "Authorized company users can update leads"
  ON public.leads FOR UPDATE
  TO authenticated
  USING (public.can_access_lead(id))
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND public.can_access_lead(id)
      AND public.lead_protected_fields_unchanged(id, assigned_employee_id, created_by)
    )
  );

CREATE POLICY "Only admins can delete leads"
  ON public.leads FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 6e. public.projects, updates, documents, & project_email_links policies
CREATE POLICY "Authorized company users can view projects"
  ON public.projects FOR SELECT
  TO authenticated
  USING (public.can_access_project(id));

CREATE POLICY "Authorized company users can create projects"
  ON public.projects FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND created_by = auth.uid()
      AND assigned_employee_id = auth.uid()
      AND public.can_access_client(client_id)
    )
  );

CREATE POLICY "Authorized company users can update projects"
  ON public.projects FOR UPDATE
  TO authenticated
  USING (public.can_access_project(id))
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND public.can_access_project(id)
      AND public.project_protected_fields_unchanged(id, client_id, assigned_employee_id, created_by)
    )
  );

CREATE POLICY "Only admins can delete projects"
  ON public.projects FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

CREATE POLICY "Authorized company users can view project updates"
  ON public.project_updates FOR SELECT
  TO authenticated
  USING (public.can_access_project(project_id));

CREATE POLICY "Authorized company users can add project updates"
  ON public.project_updates FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND employee_id = auth.uid()
      AND public.can_access_project(project_id)
    )
  );

CREATE POLICY "Authorized company users can view project documents"
  ON public.project_documents FOR SELECT
  TO authenticated
  USING (public.can_access_project_documents(project_id));

CREATE POLICY "Authorized company users can upload project documents"
  ON public.project_documents FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND uploaded_by = auth.uid()
      AND public.can_access_project_documents(project_id)
    )
  );

CREATE POLICY "Only admins can delete project documents"
  ON public.project_documents FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

CREATE POLICY "Authorized company users can view project email links"
  ON public.project_email_links FOR SELECT
  TO authenticated
  USING (public.can_manage_project_email_link(project_id, conversation_id));

CREATE POLICY "Authorized company users can create project email links"
  ON public.project_email_links FOR INSERT
  TO authenticated
  WITH CHECK (
    (public.is_admin_user() OR (linked_by = auth.uid()))
    AND public.can_manage_project_email_link(project_id, conversation_id)
  );

CREATE POLICY "Authorized company users can delete project email links"
  ON public.project_email_links FOR DELETE
  TO authenticated
  USING (public.can_manage_project_email_link(project_id, conversation_id));

-- 6f. public.communication_logs & public.follow_ups policies
-- Strictly require can_access_client(client_id) so client reassignment revokes access immediately.
CREATE POLICY "Authorized company users can view communication logs"
  ON public.communication_logs FOR SELECT
  TO authenticated
  USING (
    public.is_admin_user()
    OR (
      public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  );

CREATE POLICY "Authorized company users can create communication logs"
  ON public.communication_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND employee_id = auth.uid()
      AND public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  );

CREATE POLICY "Authorized company users can update communication logs"
  ON public.communication_logs FOR UPDATE
  TO authenticated
  USING (
    public.is_admin_user()
    OR (
      public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  )
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
      AND public.communication_log_protected_fields_unchanged(id, client_id, project_id, employee_id)
    )
  );

CREATE POLICY "Authorized company users can view follow-ups"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (
    public.is_admin_user()
    OR (
      public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  );

CREATE POLICY "Authorized company users can create follow-ups"
  ON public.follow_ups FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND created_by = auth.uid()
      AND assigned_employee_id = auth.uid()
      AND public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  );

CREATE POLICY "Authorized company users can update follow-ups"
  ON public.follow_ups FOR UPDATE
  TO authenticated
  USING (
    public.is_admin_user()
    OR (
      public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  )
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
      AND public.follow_up_protected_fields_unchanged(id, client_id, project_id, assigned_employee_id, created_by)
    )
  );

-- 6g. Read-Only Gmail Archive, Sync History, Connection, & Activity Logs policies
CREATE POLICY "Authorized company users can view conversations"
  ON public.conversations FOR SELECT
  TO authenticated
  USING (public.can_access_conversation(id));

CREATE POLICY "Only admins can update conversations"
  ON public.conversations FOR UPDATE
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

CREATE POLICY "Authorized company users can view emails"
  ON public.emails FOR SELECT
  TO authenticated
  USING (public.can_access_email(id));

CREATE POLICY "Only admins can update emails"
  ON public.emails FOR UPDATE
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

CREATE POLICY "Authorized company users can view email attachments"
  ON public.email_attachments FOR SELECT
  TO authenticated
  USING (public.can_access_email(email_id));

CREATE POLICY "Only admins can view activity logs"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.is_admin_user());

CREATE POLICY "Active company users can append activity logs"
  ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND (actor_id IS NULL OR actor_id = auth.uid())
    )
  );

CREATE POLICY "Only admins can view email sync history"
  ON public.email_sync_history FOR SELECT
  TO authenticated
  USING (public.is_admin_user());

CREATE POLICY "Only admins can view safe gmail connection status"
  ON public.gmail_connections FOR SELECT
  TO authenticated
  USING (public.is_admin_user());

-- 6h. Storage policies for project-documents & email-archives (011 mailbox-attachments untouched)
DROP POLICY IF EXISTS "Authenticated company users can read project documents" ON storage.objects;
CREATE POLICY "Authenticated company users can read project documents"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'project-documents'
    AND public.can_access_storage_project_document(name)
  );

DROP POLICY IF EXISTS "Authenticated company users can upload project documents" ON storage.objects;
CREATE POLICY "Authenticated company users can upload project documents"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'project-documents'
    AND public.can_access_storage_project_document(name)
  );

DROP POLICY IF EXISTS "Authorized company users can delete project documents from storage" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete project documents from storage" ON storage.objects;
CREATE POLICY "Admins can delete project documents from storage"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'project-documents' AND public.is_admin_user());

DROP POLICY IF EXISTS "Authorized company users can read email archives" ON storage.objects;
CREATE POLICY "Authorized company users can read email archives"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'email-archives'
    AND public.can_access_email_archive_object(name)
  );

DROP POLICY IF EXISTS "Admins can write email archives" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete email archives" ON storage.objects;

-- ----------------------------------------------------------------------------
-- 7. Function Execution Grants
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_active_company_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_company_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_valid_internal_assignee(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_valid_internal_assignee(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_client(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_client(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_lead(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_lead(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project_documents(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_storage_project_document(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_storage_project_document(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_email(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_email(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_email_archive_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_email_archive_object(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_manage_project_email_link(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_project_email_link(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_email_archive_storage_usage(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_email_archive_storage_usage(bigint, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.client_protected_fields_unchanged(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_protected_fields_unchanged(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.lead_protected_fields_unchanged(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_protected_fields_unchanged(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.project_protected_fields_unchanged(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_protected_fields_unchanged(uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.communication_log_protected_fields_unchanged(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.communication_log_protected_fields_unchanged(uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.follow_up_protected_fields_unchanged(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.follow_up_protected_fields_unchanged(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;

COMMIT;
