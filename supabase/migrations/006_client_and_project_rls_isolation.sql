-- ============================================================================
-- Phase 3 Security Audit Fix (Migration 006):
--   Client & Project Row Level Security (RLS) Isolation + Protected-Field Enforcement
--
-- Run after 001, 002, 003, 004, and 005.
-- Idempotent; preserves all existing records, project_documents isolation (003),
-- email/conversation/email_archives isolation (005), and admin-only deletes.
-- ============================================================================

-- 1. Non-recursive SECURITY DEFINER access helpers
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
                OR p.created_by = auth.uid()
                OR c.assigned_employee_id = auth.uid()
              )
          )
        )
      )
  );
$$;

-- Align can_access_project_documents with can_access_project so future 'client'
-- accounts cannot satisfy employee project rules via created_by/assigned_employee_id.
CREATE OR REPLACE FUNCTION public.can_access_project_documents(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.can_access_project(p_project_id);
$$;

-- Protected-field immutability helpers for non-admin UPDATE policies (no recursion)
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

CREATE OR REPLACE FUNCTION public.follow_up_protected_fields_unchanged(
  p_follow_up_id uuid,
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
    FROM public.follow_ups f
    WHERE f.id = p_follow_up_id
      AND f.client_id IS NOT DISTINCT FROM p_client_id
      AND f.assigned_employee_id IS NOT DISTINCT FROM p_assigned_employee_id
      AND f.created_by IS NOT DISTINCT FROM p_created_by
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_client(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_client(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project_documents(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.client_protected_fields_unchanged(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_protected_fields_unchanged(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.project_protected_fields_unchanged(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_protected_fields_unchanged(uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.follow_up_protected_fields_unchanged(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.follow_up_protected_fields_unchanged(uuid, uuid, uuid, uuid) TO authenticated, service_role;

-- 2. Replace broad public.clients SELECT, INSERT, UPDATE policies
DROP POLICY IF EXISTS "Company users can view clients" ON public.clients;
DROP POLICY IF EXISTS "Authorized company users can view clients" ON public.clients;
CREATE POLICY "Authorized company users can view clients"
  ON public.clients FOR SELECT
  TO authenticated
  USING (public.can_access_client(id));

DROP POLICY IF EXISTS "Company users can create clients" ON public.clients;
DROP POLICY IF EXISTS "Authorized company users can create clients" ON public.clients;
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

DROP POLICY IF EXISTS "Company users can update clients" ON public.clients;
DROP POLICY IF EXISTS "Authorized company users can update clients" ON public.clients;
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

-- 3. Replace broad public.projects SELECT, INSERT, UPDATE policies
DROP POLICY IF EXISTS "Company users can view projects" ON public.projects;
DROP POLICY IF EXISTS "Authorized company users can view projects" ON public.projects;
CREATE POLICY "Authorized company users can view projects"
  ON public.projects FOR SELECT
  TO authenticated
  USING (public.can_access_project(id));

DROP POLICY IF EXISTS "Company users can create projects" ON public.projects;
DROP POLICY IF EXISTS "Authorized company users can create projects" ON public.projects;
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

DROP POLICY IF EXISTS "Company users can update projects" ON public.projects;
DROP POLICY IF EXISTS "Authorized company users can update projects" ON public.projects;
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

-- 4. Scope child / related tables (project_updates, communication_logs, follow_ups)
--    so unauthorized employees cannot read/write another employee's client or project records.
DROP POLICY IF EXISTS "Company users can view project updates" ON public.project_updates;
DROP POLICY IF EXISTS "Authorized company users can view project updates" ON public.project_updates;
CREATE POLICY "Authorized company users can view project updates"
  ON public.project_updates FOR SELECT
  TO authenticated
  USING (public.can_access_project(project_id));

DROP POLICY IF EXISTS "Company users can add project updates" ON public.project_updates;
DROP POLICY IF EXISTS "Authorized company users can add project updates" ON public.project_updates;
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

DROP POLICY IF EXISTS "Company users can view communication logs" ON public.communication_logs;
DROP POLICY IF EXISTS "Authorized company users can view communication logs" ON public.communication_logs;
CREATE POLICY "Authorized company users can view communication logs"
  ON public.communication_logs FOR SELECT
  TO authenticated
  USING (
    public.can_access_client(client_id)
    OR (project_id IS NOT NULL AND public.can_access_project(project_id))
  );

DROP POLICY IF EXISTS "Company users can create communication logs" ON public.communication_logs;
DROP POLICY IF EXISTS "Authorized company users can create communication logs" ON public.communication_logs;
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

DROP POLICY IF EXISTS "Company users can update communication logs" ON public.communication_logs;
DROP POLICY IF EXISTS "Authorized company users can update communication logs" ON public.communication_logs;
CREATE POLICY "Authorized company users can update communication logs"
  ON public.communication_logs FOR UPDATE
  TO authenticated
  USING (
    public.can_access_client(client_id)
    OR (project_id IS NOT NULL AND public.can_access_project(project_id))
  )
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND employee_id = auth.uid()
      AND public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  );

DROP POLICY IF EXISTS "Company users can view follow-ups" ON public.follow_ups;
DROP POLICY IF EXISTS "Authorized company users can view follow-ups" ON public.follow_ups;
CREATE POLICY "Authorized company users can view follow-ups"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (
    public.can_access_client(client_id)
    OR (project_id IS NOT NULL AND public.can_access_project(project_id))
    OR (public.is_active_company_user() AND assigned_employee_id = auth.uid())
  );

DROP POLICY IF EXISTS "Company users can create follow-ups" ON public.follow_ups;
DROP POLICY IF EXISTS "Authorized company users can create follow-ups" ON public.follow_ups;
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

DROP POLICY IF EXISTS "Company users can update follow-ups" ON public.follow_ups;
DROP POLICY IF EXISTS "Authorized company users can update follow-ups" ON public.follow_ups;
CREATE POLICY "Authorized company users can update follow-ups"
  ON public.follow_ups FOR UPDATE
  TO authenticated
  USING (
    public.can_access_client(client_id)
    OR (project_id IS NOT NULL AND public.can_access_project(project_id))
    OR (public.is_active_company_user() AND assigned_employee_id = auth.uid())
  )
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND (public.can_access_client(client_id) OR assigned_employee_id = auth.uid())
      AND (project_id IS NULL OR public.can_access_project(project_id))
      AND public.follow_up_protected_fields_unchanged(id, client_id, assigned_employee_id, created_by)
    )
  );
