-- ============================================================================
-- Migration 014 ROLLBACK (PROPOSED): Non-Destructive Schema & RLS Rollback
--
-- GOAL:
--   Safely reverse the RLS, RPC, and lead-link transitions introduced by
--   014_provisioning_unified_clients_and_rls.sql and restore Migration 009 + 012
--   policies, functions, and grants WITHOUT deleting any users, clients,
--   migrated leads, post-migration client edits, projects, follow-ups,
--   communications, mailboxes, emails, or Gmail archives.
--
-- DATA PRESERVATION / IRREVERSIBLE NOTES:
--   - Preserves public.users provisioning columns (portal_id, personal_email,
--     must_change_password, etc.), public.clients unified columns & migrated
--     records (LD-1001, LD-1002, and post-migration edits), public.follow_ups.item_type,
--     public.employee_credential_deliveries, and public.lead_to_client_migration_map
--     as locked service_role-only history.
--   - Restores public.leads.status / converted_client_id / converted_at for rows
--     originally migrated solely by Migration 014 (via lead_to_client_migration_map)
--     while keeping any migrated/edited client rows intact in public.clients.
--   - Drops only ephemeral auth_rate_limit_hits counters, 014 triggers/RPCs, and
--     014 guard functions.
--   - Only narrows clients_status_check back to 001 values if no rows currently
--     store 'New Lead', 'Negotiation', or 'Converted'; otherwise preserves the
--     widened check constraint safely so existing client rows remain valid.
--
-- IMPORTANT:
--   - Do NOT execute against any live database without explicit approval.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Drop Migration 014 Triggers & Provisioning/Auth RPCs
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_users_normalize_provisioning ON public.users;
DROP FUNCTION IF EXISTS public.normalize_user_provisioning_fields();

DROP FUNCTION IF EXISTS public.check_auth_rate_limit(text, text, integer, integer);
DROP FUNCTION IF EXISTS public.record_auth_failure(text, integer, integer, integer);
DROP FUNCTION IF EXISTS public.clear_auth_failures(text);
DROP TABLE IF EXISTS public.auth_rate_limit_hits;

-- Lock down 014 audit/mapping tables as service_role-only while preserving rows
DO $$
BEGIN
  IF to_regclass('public.employee_credential_deliveries') IS NOT NULL THEN
    REVOKE ALL ON public.employee_credential_deliveries FROM PUBLIC, anon, authenticated;
    GRANT ALL PRIVILEGES ON public.employee_credential_deliveries TO service_role;
  END IF;
  IF to_regclass('public.lead_to_client_migration_map') IS NOT NULL THEN
    REVOKE ALL ON public.lead_to_client_migration_map FROM PUBLIC, anon, authenticated;
    GRANT ALL PRIVILEGES ON public.lead_to_client_migration_map TO service_role;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Restore Original public.leads Conversion Metadata Safely
--    (Preserves every public.clients row and post-migration edits!)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.lead_to_client_migration_map') IS NOT NULL THEN
    UPDATE public.leads l
    SET status = CASE
          WHEN m.original_lead_status NOT IN ('Converted', 'Active Client')
            AND EXISTS (
              SELECT 1
              FROM public.leads l2
              WHERE l2.id <> l.id
                AND LOWER(l2.email) = LOWER(l.email)
                AND l2.status NOT IN ('Converted', 'Active Client')
            )
            THEN l.status
          ELSE m.original_lead_status
        END,
        converted_client_id = m.original_converted_client_id,
        converted_at = m.original_converted_at
    FROM public.lead_to_client_migration_map m
    WHERE l.id = m.lead_id
      AND m.migration_action IN ('matched_existing_email', 'inserted_client');
  END IF;
END $$;

-- Restore 001 clients status check ONLY when no rows use unified pipeline statuses
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.clients
    WHERE status IN ('New Lead', 'Negotiation', 'Converted')
  ) THEN
    ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_status_check;
    ALTER TABLE public.clients
      ADD CONSTRAINT clients_status_check
      CHECK (status IN ('Lead', 'Contacted', 'Interested', 'Active', 'Inactive', 'Archived'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Drop Migration 014 Policies Before Removing 014 Helper Functions
-- ----------------------------------------------------------------------------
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

DROP FUNCTION IF EXISTS public.can_access_lead(uuid);
DROP FUNCTION IF EXISTS public.client_protected_fields_unchanged(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.lead_protected_fields_unchanged(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.project_protected_fields_unchanged(uuid, uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.communication_log_protected_fields_unchanged(uuid, uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.follow_up_protected_fields_unchanged(uuid, uuid, uuid, uuid, uuid);

-- ----------------------------------------------------------------------------
-- 4. Restore Pre-014 Helper Functions (Migrations 002 & 009 Semantics)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid()
      AND is_active = true
      AND role = 'admin'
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

CREATE OR REPLACE FUNCTION public.user_role_unchanged(p_user_id uuid, p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = p_user_id
      AND u.role IS NOT DISTINCT FROM p_role
  );
$$;

CREATE OR REPLACE FUNCTION public.client_created_by_unchanged(p_client_id uuid, p_created_by uuid)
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
      AND c.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

CREATE OR REPLACE FUNCTION public.project_created_by_unchanged(p_project_id uuid, p_created_by uuid)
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
      AND p.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

CREATE OR REPLACE FUNCTION public.follow_up_created_by_unchanged(p_follow_up_id uuid, p_created_by uuid)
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
      AND f.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_client(p_client_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_company_user()
     AND EXISTS (SELECT 1 FROM public.clients c WHERE c.id = p_client_id);
$$;

CREATE OR REPLACE FUNCTION public.can_access_project(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_company_user()
     AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id);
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
  IF auth.uid() IS NULL OR NOT public.is_active_company_user() THEN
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
  SELECT public.is_active_company_user()
     AND EXISTS (SELECT 1 FROM public.emails e WHERE e.id = p_email_id);
$$;

CREATE OR REPLACE FUNCTION public.can_access_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_company_user()
     AND EXISTS (SELECT 1 FROM public.conversations cv WHERE cv.id = p_conversation_id);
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
  IF auth.uid() IS NULL OR NOT public.is_active_company_user() THEN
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
    AND public.is_active_company_user()
    AND EXISTS (
      SELECT 1
      FROM public.projects p
      JOIN public.conversations cv ON cv.id = p_conversation_id
      WHERE p.id = p_project_id
        AND p.client_id IS NOT NULL
        AND cv.client_id IS NOT NULL
        AND p.client_id = cv.client_id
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
  IF auth.uid() IS NOT NULL AND NOT public.is_active_company_user() THEN
    RAISE EXCEPTION 'Active company account required to view archive storage usage.'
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

-- ----------------------------------------------------------------------------
-- 5. Restore Pre-014 (Migration 009 + 012) Table Grants & RLS Policies
-- ----------------------------------------------------------------------------
REVOKE ALL ON public.users, public.clients, public.leads, public.projects,
  public.project_updates, public.project_documents, public.project_email_links,
  public.communication_logs, public.follow_ups, public.conversations,
  public.emails, public.email_attachments, public.activity_logs,
  public.email_sync_history, public.gmail_connections,
  public.email_storage_reservations
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.users TO authenticated;
GRANT ALL PRIVILEGES ON public.users TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.clients, public.leads, public.projects, public.project_updates,
  public.project_documents, public.project_email_links,
  public.communication_logs, public.follow_ups
TO authenticated;

GRANT SELECT, UPDATE ON public.conversations, public.emails TO authenticated;
GRANT SELECT ON public.email_attachments, public.email_sync_history TO authenticated;
GRANT SELECT, INSERT ON public.activity_logs TO authenticated;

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

REVOKE ALL ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq FROM PUBLIC, anon;
GRANT USAGE, SELECT ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq TO authenticated, service_role;

-- Restore 009 Policies
CREATE POLICY "Active company users can view team directory"
  ON public.users FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Active company users can provision standard user profiles"
  ON public.users FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user() AND role = 'employee');

CREATE POLICY "Active company users can update team profiles without changing roles"
  ON public.users FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.user_role_unchanged(id, role)
    AND (id <> auth.uid() OR is_active = true)
  );

CREATE POLICY "Authorized company users can view clients"
  ON public.clients FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Authorized company users can create clients"
  ON public.clients FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND created_by = auth.uid()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

CREATE POLICY "Authorized company users can update clients"
  ON public.clients FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
    AND public.client_created_by_unchanged(id, created_by)
  );

CREATE POLICY "Authorized company users can delete clients"
  ON public.clients FOR DELETE
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Company users can view leads"
  ON public.leads FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Company users can create leads"
  ON public.leads FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND (created_by IS NULL OR created_by = auth.uid())
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

CREATE POLICY "Company users can update leads"
  ON public.leads FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

CREATE POLICY "Authorized company users can delete leads"
  ON public.leads FOR DELETE
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Authorized company users can view projects"
  ON public.projects FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Authorized company users can create projects"
  ON public.projects FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND created_by = auth.uid()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

CREATE POLICY "Authorized company users can update projects"
  ON public.projects FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
    AND public.project_created_by_unchanged(id, created_by)
  );

CREATE POLICY "Authorized company users can delete projects"
  ON public.projects FOR DELETE
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Authorized company users can view project updates"
  ON public.project_updates FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Authorized company users can add project updates"
  ON public.project_updates FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND employee_id = auth.uid()
  );

CREATE POLICY "Company users can view project documents"
  ON public.project_documents FOR SELECT
  TO authenticated
  USING (public.can_access_project_documents(project_id));

CREATE POLICY "Company users can upload project documents"
  ON public.project_documents FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND uploaded_by = auth.uid()
    AND public.can_access_project_documents(project_id)
  );

CREATE POLICY "Authorized company users can delete project documents"
  ON public.project_documents FOR DELETE
  TO authenticated
  USING (public.can_access_project_documents(project_id));

CREATE POLICY "Authorized users can view project email links"
  ON public.project_email_links FOR SELECT
  TO authenticated
  USING (public.can_manage_project_email_link(project_id, conversation_id));

CREATE POLICY "Authorized users can insert project email links"
  ON public.project_email_links FOR INSERT
  TO authenticated
  WITH CHECK (public.can_manage_project_email_link(project_id, conversation_id));

CREATE POLICY "Authorized users can update project email links"
  ON public.project_email_links FOR UPDATE
  TO authenticated
  USING (public.can_manage_project_email_link(project_id, conversation_id))
  WITH CHECK (public.can_manage_project_email_link(project_id, conversation_id));

CREATE POLICY "Authorized users can delete project email links"
  ON public.project_email_links FOR DELETE
  TO authenticated
  USING (public.can_manage_project_email_link(project_id, conversation_id));

CREATE POLICY "Authorized company users can view communication logs"
  ON public.communication_logs FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Authorized company users can create communication logs"
  ON public.communication_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(employee_id)
  );

CREATE POLICY "Authorized company users can update communication logs"
  ON public.communication_logs FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(employee_id)
  );

CREATE POLICY "Authorized company users can view follow-ups"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Authorized company users can create follow-ups"
  ON public.follow_ups FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND created_by = auth.uid()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

CREATE POLICY "Authorized company users can update follow-ups"
  ON public.follow_ups FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
    AND public.follow_up_created_by_unchanged(id, created_by)
  );

CREATE POLICY "Company users can view conversations"
  ON public.conversations FOR SELECT
  TO authenticated
  USING (public.can_access_conversation(id));

CREATE POLICY "Authorized company users can match conversations"
  ON public.conversations FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

CREATE POLICY "Company users can view emails"
  ON public.emails FOR SELECT
  TO authenticated
  USING (public.can_access_email(id));

CREATE POLICY "Authorized company users can match emails"
  ON public.emails FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

CREATE POLICY "Company users can view email attachments"
  ON public.email_attachments FOR SELECT
  TO authenticated
  USING (public.can_access_email(email_id));

CREATE POLICY "Active company users can view activity logs"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Company users can insert activity logs"
  ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

CREATE POLICY "Active company users can view email sync history"
  ON public.email_sync_history FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

CREATE POLICY "Active company users can view safe gmail status"
  ON public.gmail_connections FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

-- Restore 009 storage policies (leaving 011 mailbox-attachments intact)
DROP POLICY IF EXISTS "Admins can delete project documents from storage" ON storage.objects;
DROP POLICY IF EXISTS "Authorized company users can delete project documents from storage" ON storage.objects;
CREATE POLICY "Authorized company users can delete project documents from storage"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'project-documents'
    AND public.can_access_storage_project_document(name)
  );

-- Restore 009 function grants
REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_active_company_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_company_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_valid_internal_assignee(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_valid_internal_assignee(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.user_role_unchanged(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_role_unchanged(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.client_created_by_unchanged(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_created_by_unchanged(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.project_created_by_unchanged(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_created_by_unchanged(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.follow_up_created_by_unchanged(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.follow_up_created_by_unchanged(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_client(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_client(uuid) TO authenticated, service_role;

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

COMMIT;
