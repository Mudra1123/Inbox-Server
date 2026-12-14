-- ============================================================================
-- Phase 3 Security Hardening (Migration 005):
--   1. Email, Conversation, Attachment, & email-archives Storage Isolation
--   2. Future Client Account Protection & Safe Pending-Approval Signup Default
-- Run after 001, 002, 003, and 004. Idempotent; preserves all existing records
-- and project_documents isolation policies.
-- ============================================================================

-- 1. Allow 'client' role in public.users for future client portal accounts
--    while keeping internal CRM policies strictly limited to admin/employee.
DO $$
DECLARE
  v_con_name text;
BEGIN
  SELECT c.conname INTO v_con_name
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'users'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%role%'
  LIMIT 1;

  IF v_con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT %I', v_con_name);
  END IF;
END $$;

ALTER TABLE public.users
  ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'employee', 'client'));

-- 2. Harden is_active_company_user() so ONLY active internal staff ('admin', 'employee')
--    pass internal CRM RLS policies (future 'client' accounts are excluded).
CREATE OR REPLACE FUNCTION public.is_active_company_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users
    WHERE id = auth.uid()
      AND is_active = true
      AND role IN ('admin', 'employee')
  );
$$;

-- Harden current_user_role() consistently for active users
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.users
  WHERE id = auth.uid()
    AND is_active = true
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.is_active_company_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_company_user() TO authenticated, service_role;

-- 3. Harden handle_new_auth_user():
--    Unknown public signups default to role = 'employee' AND is_active = false
--    (pending administrator approval). Existing active accounts are untouched
--    because ON CONFLICT DO UPDATE never modifies role or is_active.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_initials text;
BEGIN
  v_full_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    split_part(NEW.email, '@', 1)
  );
  v_initials := UPPER(
    LEFT(split_part(v_full_name, ' ', 1), 1) ||
    COALESCE(NULLIF(LEFT(split_part(v_full_name, ' ', 2), 1), ''), '')
  );

  INSERT INTO public.users (id, email, full_name, role, avatar_initials, is_active)
  VALUES (NEW.id, LOWER(NEW.email), v_full_name, 'employee', v_initials, false)
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(public.users.full_name, ''), EXCLUDED.full_name);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

-- 4. Email, Conversation, & Attachment Access Isolation Helpers (non-recursive)
--    - Admins: all emails, unmatched emails, conversations, & attachments.
--    - Active Employees: only matched emails (client_id IS NOT NULL) belonging to
--      their assigned clients OR linked via project_email_links to projects they
--      can access via can_access_project_documents(project_id).
--    - Client role, inactive users, and anon: denied.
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

REVOKE ALL ON FUNCTION public.can_access_email(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_email(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_email_archive_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_email_archive_object(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_manage_project_email_link(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_project_email_link(uuid, uuid) TO authenticated, service_role;

-- 5. Update conversations, emails, email_attachments, project_email_links, & email-archives policies
DROP POLICY IF EXISTS "Company users can view conversations" ON public.conversations;
CREATE POLICY "Company users can view conversations"
  ON public.conversations FOR SELECT
  TO authenticated
  USING (public.can_access_conversation(id));

DROP POLICY IF EXISTS "Company users can view emails" ON public.emails;
CREATE POLICY "Company users can view emails"
  ON public.emails FOR SELECT
  TO authenticated
  USING (public.can_access_email(id));

DROP POLICY IF EXISTS "Company users can view email attachments" ON public.email_attachments;
CREATE POLICY "Company users can view email attachments"
  ON public.email_attachments FOR SELECT
  TO authenticated
  USING (public.can_access_email(email_id));

DROP POLICY IF EXISTS "Company users can view project email links" ON public.project_email_links;
DROP POLICY IF EXISTS "Company users can manage project email links" ON public.project_email_links;
DROP POLICY IF EXISTS "Authorized users can view project email links" ON public.project_email_links;
DROP POLICY IF EXISTS "Authorized users can insert project email links" ON public.project_email_links;
DROP POLICY IF EXISTS "Authorized users can update project email links" ON public.project_email_links;
DROP POLICY IF EXISTS "Authorized users can delete project email links" ON public.project_email_links;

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

DROP POLICY IF EXISTS "Active company users can read email archives" ON storage.objects;
DROP POLICY IF EXISTS "Authorized company users can read email archives" ON storage.objects;
CREATE POLICY "Authorized company users can read email archives"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'email-archives'
    AND public.can_access_email_archive_object(name)
  );
