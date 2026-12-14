-- ============================================================================
-- Migration 009 (PROPOSED): Unified Common-User PostgreSQL RLS Policies
--
-- GOAL:
--   Align database RLS policies with the single common workspace user model
--   so all active authenticated company users share identical workspace access
--   to CRM, Project, Email, Document, Sync History, and Activity Log records,
--   while preserving:
--     1. Strict authentication & active-account checks (no anon/inactive access)
--     2. Immutable ownership/audit metadata (created_by, uploaded_by, actor_id)
--     3. Storage path validation & private buckets
--     4. Read-only Gmail archive integrity & 5 GB atomic quota enforcement
--     5. Server-only OAuth token & role-escalation protection
--
-- IMPORTANT:
--   - Does NOT modify migrations 001–007 or apply migration 008.
--   - Depends ONLY on objects created in migrations 001–007.
--   - Do NOT execute against live Supabase without explicit approval.
-- ============================================================================

-- 1. Common Active-User Helpers (SECURITY DEFINER, non-recursive)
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

-- 2. Unified Access Helpers (preserve object-existence, path regex, & same-client linking checks)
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

  -- Storage path must strictly follow "<project_uuid>/<filename>"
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

  -- Storage path must strictly follow "<email_uuid>/<filename>"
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

-- Restrict storage usage summary RPC to active company users & service_role (deny inactive/client/anon)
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

-- 3. Unified Common-User Table Policies

-- 3a. public.users (no role escalation, no self-deactivation, no user DELETE)
DROP POLICY IF EXISTS "Active company users can view team directory" ON public.users;
CREATE POLICY "Active company users can view team directory"
  ON public.users FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Users can update own non-role profile fields" ON public.users;
DROP POLICY IF EXISTS "Admins can manage all user profiles" ON public.users;
DROP POLICY IF EXISTS "Active company users can provision standard user profiles" ON public.users;
CREATE POLICY "Active company users can provision standard user profiles"
  ON public.users FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND role = 'employee'
  );

DROP POLICY IF EXISTS "Active company users can update team profiles without changing roles" ON public.users;
CREATE POLICY "Active company users can update team profiles without changing roles"
  ON public.users FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.user_role_unchanged(id, role)
    AND (id <> auth.uid() OR is_active = true)
  );

-- 3b. public.clients
DROP POLICY IF EXISTS "Authorized company users can view clients" ON public.clients;
CREATE POLICY "Authorized company users can view clients"
  ON public.clients FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Authorized company users can create clients" ON public.clients;
CREATE POLICY "Authorized company users can create clients"
  ON public.clients FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND created_by = auth.uid()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

DROP POLICY IF EXISTS "Authorized company users can update clients" ON public.clients;
CREATE POLICY "Authorized company users can update clients"
  ON public.clients FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
    AND public.client_created_by_unchanged(id, created_by)
  );

DROP POLICY IF EXISTS "Only admins can delete clients" ON public.clients;
DROP POLICY IF EXISTS "Authorized company users can delete clients" ON public.clients;
CREATE POLICY "Authorized company users can delete clients"
  ON public.clients FOR DELETE
  TO authenticated
  USING (public.is_active_company_user());

-- 3c. public.leads
DROP POLICY IF EXISTS "Company users can create leads" ON public.leads;
CREATE POLICY "Company users can create leads"
  ON public.leads FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND (created_by IS NULL OR created_by = auth.uid())
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

DROP POLICY IF EXISTS "Company users can update leads" ON public.leads;
CREATE POLICY "Company users can update leads"
  ON public.leads FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

DROP POLICY IF EXISTS "Only admins can delete leads" ON public.leads;
DROP POLICY IF EXISTS "Authorized company users can delete leads" ON public.leads;
CREATE POLICY "Authorized company users can delete leads"
  ON public.leads FOR DELETE
  TO authenticated
  USING (public.is_active_company_user());

-- 3d. public.projects
DROP POLICY IF EXISTS "Authorized company users can view projects" ON public.projects;
CREATE POLICY "Authorized company users can view projects"
  ON public.projects FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Authorized company users can create projects" ON public.projects;
CREATE POLICY "Authorized company users can create projects"
  ON public.projects FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND created_by = auth.uid()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

DROP POLICY IF EXISTS "Authorized company users can update projects" ON public.projects;
CREATE POLICY "Authorized company users can update projects"
  ON public.projects FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
    AND public.project_created_by_unchanged(id, created_by)
  );

DROP POLICY IF EXISTS "Only admins can delete projects" ON public.projects;
DROP POLICY IF EXISTS "Authorized company users can delete projects" ON public.projects;
CREATE POLICY "Authorized company users can delete projects"
  ON public.projects FOR DELETE
  TO authenticated
  USING (public.is_active_company_user());

-- 3e. public.project_updates (append-only; UPDATE/DELETE restricted to service_role)
DROP POLICY IF EXISTS "Authorized company users can view project updates" ON public.project_updates;
CREATE POLICY "Authorized company users can view project updates"
  ON public.project_updates FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Authorized company users can add project updates" ON public.project_updates;
CREATE POLICY "Authorized company users can add project updates"
  ON public.project_updates FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND employee_id = auth.uid()
  );

-- 3f. public.communication_logs
DROP POLICY IF EXISTS "Authorized company users can view communication logs" ON public.communication_logs;
CREATE POLICY "Authorized company users can view communication logs"
  ON public.communication_logs FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Authorized company users can create communication logs" ON public.communication_logs;
CREATE POLICY "Authorized company users can create communication logs"
  ON public.communication_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(employee_id)
  );

DROP POLICY IF EXISTS "Authorized company users can update communication logs" ON public.communication_logs;
CREATE POLICY "Authorized company users can update communication logs"
  ON public.communication_logs FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(employee_id)
  );

-- 3g. public.follow_ups
DROP POLICY IF EXISTS "Authorized company users can view follow-ups" ON public.follow_ups;
CREATE POLICY "Authorized company users can view follow-ups"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Authorized company users can create follow-ups" ON public.follow_ups;
CREATE POLICY "Authorized company users can create follow-ups"
  ON public.follow_ups FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND created_by = auth.uid()
    AND public.is_valid_internal_assignee(assigned_employee_id)
  );

DROP POLICY IF EXISTS "Authorized company users can update follow-ups" ON public.follow_ups;
CREATE POLICY "Authorized company users can update follow-ups"
  ON public.follow_ups FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (
    public.is_active_company_user()
    AND public.is_valid_internal_assignee(assigned_employee_id)
    AND public.follow_up_created_by_unchanged(id, created_by)
  );

-- 3h. public.project_documents & private Storage bucket 'project-documents'
DROP POLICY IF EXISTS "Company users can view project documents" ON public.project_documents;
CREATE POLICY "Company users can view project documents"
  ON public.project_documents FOR SELECT
  TO authenticated
  USING (public.can_access_project_documents(project_id));

DROP POLICY IF EXISTS "Company users can upload project documents" ON public.project_documents;
CREATE POLICY "Company users can upload project documents"
  ON public.project_documents FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_company_user()
    AND uploaded_by = auth.uid()
    AND public.can_access_project_documents(project_id)
  );

DROP POLICY IF EXISTS "Only admins can delete project documents" ON public.project_documents;
DROP POLICY IF EXISTS "Authorized company users can delete project documents" ON public.project_documents;
CREATE POLICY "Authorized company users can delete project documents"
  ON public.project_documents FOR DELETE
  TO authenticated
  USING (public.can_access_project_documents(project_id));

DROP POLICY IF EXISTS "Admins can delete project documents from storage" ON storage.objects;
DROP POLICY IF EXISTS "Authorized company users can delete project documents from storage" ON storage.objects;
CREATE POLICY "Authorized company users can delete project documents from storage"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'project-documents'
    AND public.can_access_storage_project_document(name)
  );

-- 3i. Read-Only Gmail Archive Tables (emails, conversations, email_attachments, email-archives)
--     Active company users can read all emails/threads and match clients (UPDATE on emails/conversations).
--     INSERT & DELETE remain service_role-only to prevent forged or deleted Gmail records.
DROP POLICY IF EXISTS "Admins can manage conversations" ON public.conversations;
DROP POLICY IF EXISTS "Authorized company users can match conversations" ON public.conversations;
CREATE POLICY "Authorized company users can match conversations"
  ON public.conversations FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Admins can manage emails" ON public.emails;
DROP POLICY IF EXISTS "Authorized company users can match emails" ON public.emails;
CREATE POLICY "Authorized company users can match emails"
  ON public.emails FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Admins can manage email attachments" ON public.email_attachments;

DROP POLICY IF EXISTS "Admins can write email archives" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete email archives" ON storage.objects;

-- 3j. public.activity_logs & public.email_sync_history
DROP POLICY IF EXISTS "Admins can view activity logs" ON public.activity_logs;
DROP POLICY IF EXISTS "Active company users can view activity logs" ON public.activity_logs;
CREATE POLICY "Active company users can view activity logs"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Admins can view email sync history" ON public.email_sync_history;
DROP POLICY IF EXISTS "Admins can manage email sync history" ON public.email_sync_history;
DROP POLICY IF EXISTS "Active company users can view email sync history" ON public.email_sync_history;
CREATE POLICY "Active company users can view email sync history"
  ON public.email_sync_history FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

-- 3k. public.gmail_connections & public.email_storage_reservations
--     Tokens (encrypted_access_token, encrypted_refresh_token) and reservations remain
--     strictly hidden from authenticated JWTs; non-secret status metadata is readable by active users.
REVOKE ALL ON public.gmail_connections FROM PUBLIC, anon, authenticated;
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
GRANT ALL PRIVILEGES ON public.gmail_connections TO service_role;

DROP POLICY IF EXISTS "Only admins can access gmail connections" ON public.gmail_connections;
DROP POLICY IF EXISTS "Active company users can view safe gmail status" ON public.gmail_connections;
CREATE POLICY "Active company users can view safe gmail status"
  ON public.gmail_connections FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

REVOKE ALL ON public.email_storage_reservations FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON public.email_storage_reservations TO service_role;
DROP POLICY IF EXISTS "Only admins can access email storage reservations" ON public.email_storage_reservations;

-- 4. Function Execution Grants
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
