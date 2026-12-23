-- ============================================================================
-- Migration 013: Enforce Admin vs Employee Least-Privilege RLS & Grants
-- Replaces temporary common-user RLS (009) with role-separated access:
--   - Admin: full company-wide CRM, team management, Gmail OAuth/sync, reports,
--            activity logs, and deletes.
--   - Employee: assigned-records only (Leads, Clients, Projects, Updates,
--               Documents, Communications, Follow-ups, and matched/linked Emails);
--               no team management, no Gmail OAuth/sync, no deletes, no audit logs.
-- Run after 001–012 in Supabase SQL Editor. Idempotent; preserves all records.
-- ============================================================================

-- 1. Core role & record-access helper functions (SECURITY DEFINER, non-recursive)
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
      AND (
        u.role = 'admin'
        OR (
          u.role = 'employee'
          AND EXISTS (
            SELECT 1
            FROM public.leads l
            WHERE l.id = p_lead_id
              AND (l.assigned_employee_id = auth.uid() OR l.created_by = auth.uid())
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

CREATE OR REPLACE FUNCTION public.can_access_project_documents(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.can_access_project(p_project_id);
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

-- 2. Table & Sequence Privileges
REVOKE ALL ON public.users, public.clients, public.leads, public.projects,
  public.project_updates, public.project_documents, public.project_email_links,
  public.communication_logs, public.follow_ups, public.conversations,
  public.emails, public.email_attachments, public.activity_logs,
  public.email_sync_history FROM PUBLIC, anon;

GRANT SELECT ON public.users TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.users TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.clients, public.leads, public.projects, public.project_updates,
  public.project_documents, public.project_email_links,
  public.communication_logs, public.follow_ups TO authenticated;

GRANT SELECT ON public.conversations, public.emails, public.email_attachments,
  public.activity_logs, public.email_sync_history TO authenticated;
GRANT INSERT ON public.activity_logs TO authenticated;

GRANT ALL PRIVILEGES ON
  public.clients, public.leads, public.projects, public.project_updates,
  public.project_documents, public.project_email_links,
  public.communication_logs, public.follow_ups, public.conversations,
  public.emails, public.email_attachments, public.activity_logs,
  public.email_sync_history TO service_role;

REVOKE ALL ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq FROM PUBLIC, anon;
GRANT USAGE, SELECT ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq TO authenticated, service_role;

-- 3. public.users policies (Admin-managed writes; directory read for active company users)
DROP POLICY IF EXISTS "Active company users can view team directory" ON public.users;
CREATE POLICY "Active company users can view team directory"
  ON public.users FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Active company users can provision standard user profiles" ON public.users;
DROP POLICY IF EXISTS "Active company users can update team profiles without changing roles" ON public.users;
DROP POLICY IF EXISTS "Admins can manage all user profiles" ON public.users;
CREATE POLICY "Admins can manage all user profiles"
  ON public.users FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- 4. public.clients policies (Employee sees/edits only assigned clients; Admin deletes)
DROP POLICY IF EXISTS "Authorized company users can view clients" ON public.clients;
CREATE POLICY "Authorized company users can view clients"
  ON public.clients FOR SELECT
  TO authenticated
  USING (public.can_access_client(id));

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

DROP POLICY IF EXISTS "Authorized company users can delete clients" ON public.clients;
DROP POLICY IF EXISTS "Only admins can delete clients" ON public.clients;
CREATE POLICY "Only admins can delete clients"
  ON public.clients FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 5. public.leads policies (Employee sees/edits only assigned/own leads; Admin deletes)
DROP POLICY IF EXISTS "Company users can view leads" ON public.leads;
CREATE POLICY "Company users can view leads"
  ON public.leads FOR SELECT
  TO authenticated
  USING (public.can_access_lead(id));

DROP POLICY IF EXISTS "Company users can create leads" ON public.leads;
CREATE POLICY "Company users can create leads"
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

DROP POLICY IF EXISTS "Company users can update leads" ON public.leads;
CREATE POLICY "Company users can update leads"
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

DROP POLICY IF EXISTS "Authorized company users can delete leads" ON public.leads;
DROP POLICY IF EXISTS "Only admins can delete leads" ON public.leads;
CREATE POLICY "Only admins can delete leads"
  ON public.leads FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 6. public.projects, updates, documents, email links (Assigned isolation + Admin deletes)
DROP POLICY IF EXISTS "Authorized company users can view projects" ON public.projects;
CREATE POLICY "Authorized company users can view projects"
  ON public.projects FOR SELECT
  TO authenticated
  USING (public.can_access_project(id));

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

DROP POLICY IF EXISTS "Authorized company users can delete projects" ON public.projects;
DROP POLICY IF EXISTS "Only admins can delete projects" ON public.projects;
CREATE POLICY "Only admins can delete projects"
  ON public.projects FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

DROP POLICY IF EXISTS "Authorized company users can view project updates" ON public.project_updates;
CREATE POLICY "Authorized company users can view project updates"
  ON public.project_updates FOR SELECT
  TO authenticated
  USING (public.can_access_project(project_id));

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

DROP POLICY IF EXISTS "Authorized company users can view project documents" ON public.project_documents;
CREATE POLICY "Authorized company users can view project documents"
  ON public.project_documents FOR SELECT
  TO authenticated
  USING (public.can_access_project_documents(project_id));

DROP POLICY IF EXISTS "Authorized company users can upload project documents" ON public.project_documents;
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

DROP POLICY IF EXISTS "Authorized company users can delete project documents" ON public.project_documents;
DROP POLICY IF EXISTS "Only admins can delete project documents" ON public.project_documents;
CREATE POLICY "Only admins can delete project documents"
  ON public.project_documents FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

DROP POLICY IF EXISTS "Company users can view project email links" ON public.project_email_links;
CREATE POLICY "Company users can view project email links"
  ON public.project_email_links FOR SELECT
  TO authenticated
  USING (
    public.is_admin_user()
    OR public.can_access_project_documents(project_id)
  );

DROP POLICY IF EXISTS "Authorized company users can create project email links" ON public.project_email_links;
CREATE POLICY "Authorized company users can create project email links"
  ON public.project_email_links FOR INSERT
  TO authenticated
  WITH CHECK (
    (public.is_admin_user() OR (linked_by = auth.uid()))
    AND public.can_manage_project_email_link(project_id, conversation_id)
  );

DROP POLICY IF EXISTS "Authorized company users can delete project email links" ON public.project_email_links;
CREATE POLICY "Authorized company users can delete project email links"
  ON public.project_email_links FOR DELETE
  TO authenticated
  USING (public.can_manage_project_email_link(project_id, conversation_id));

-- 7. public.communication_logs & public.follow_ups (Scoped to assigned clients/projects/owner)
DROP POLICY IF EXISTS "Authorized company users can view communication logs" ON public.communication_logs;
CREATE POLICY "Authorized company users can view communication logs"
  ON public.communication_logs FOR SELECT
  TO authenticated
  USING (
    public.can_access_client(client_id)
    OR (project_id IS NOT NULL AND public.can_access_project(project_id))
  );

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

DROP POLICY IF EXISTS "Authorized company users can view follow-ups" ON public.follow_ups;
CREATE POLICY "Authorized company users can view follow-ups"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (
    public.can_access_client(client_id)
    OR (project_id IS NOT NULL AND public.can_access_project(project_id))
    OR (public.is_active_company_user() AND assigned_employee_id = auth.uid())
  );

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

-- 8. Gmail Conversations, Emails, Attachments, Sync History, Activity Logs, & Gmail Connection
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

DROP POLICY IF EXISTS "Active company users can view activity logs" ON public.activity_logs;
DROP POLICY IF EXISTS "Admins can view activity logs" ON public.activity_logs;
CREATE POLICY "Admins can view activity logs"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.is_admin_user());

DROP POLICY IF EXISTS "Company users can insert activity logs" ON public.activity_logs;
CREATE POLICY "Company users can insert activity logs"
  ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND (actor_id IS NULL OR actor_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Active company users can view email sync history" ON public.email_sync_history;
DROP POLICY IF EXISTS "Admins can view email sync history" ON public.email_sync_history;
CREATE POLICY "Admins can view email sync history"
  ON public.email_sync_history FOR SELECT
  TO authenticated
  USING (public.is_admin_user());

DROP POLICY IF EXISTS "Active company users can view safe gmail status" ON public.gmail_connections;
DROP POLICY IF EXISTS "Only admins can access gmail connections" ON public.gmail_connections;
CREATE POLICY "Only admins can access gmail connections"
  ON public.gmail_connections FOR SELECT
  TO authenticated
  USING (public.is_admin_user());

-- 9. Function execution grants
REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_active_company_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_company_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_client(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_client(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_lead(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_lead(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project_documents(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_email(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_email(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_manage_project_email_link(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_project_email_link(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.lead_protected_fields_unchanged(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_protected_fields_unchanged(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.client_protected_fields_unchanged(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_protected_fields_unchanged(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.project_protected_fields_unchanged(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_protected_fields_unchanged(uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.follow_up_protected_fields_unchanged(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.follow_up_protected_fields_unchanged(uuid, uuid, uuid, uuid) TO authenticated, service_role;
