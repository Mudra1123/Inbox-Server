-- ============================================================================
-- Migration 008: Four-Role RBAC (admin, manager, employee, client) + Client Portal
--
-- IMPORTANT: Review before applying to live Supabase. Do NOT modify 001–007.
-- Preserves all existing users/roles, admin-only security tables, employee
-- client/project isolation, and read-only Gmail Phase 3 preparation.
-- ============================================================================

-- 1. Extend public.users role CHECK constraint to include 'manager'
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
  ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'manager', 'employee', 'client'));

-- Prevent non-admin staff and clients from enumerating client accounts in public.users via direct RLS,
-- while allowing any authenticated user to read their own profile row.
DROP POLICY IF EXISTS "Active company users can view team directory" ON public.users;
DROP POLICY IF EXISTS "Users can view own profile" ON public.users;
CREATE POLICY "Active company users can view team directory"
  ON public.users FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND role IN ('admin', 'manager', 'employee')
    )
  );

-- 2. Secure Client-to-Auth-User Mapping Table for Client Portal
CREATE TABLE IF NOT EXISTS public.client_portal_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_client_portal_users_user_id ON public.client_portal_users(user_id);
CREATE INDEX IF NOT EXISTS idx_client_portal_users_client_id ON public.client_portal_users(client_id);
-- Enforce at most one active client portal binding per client user (L-3 consistency)
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_portal_users_single_active_user
  ON public.client_portal_users(user_id)
  WHERE is_active = true;

CREATE OR REPLACE FUNCTION public.validate_client_portal_user_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = NEW.user_id
      AND u.role = 'client'
  ) THEN
    RAISE EXCEPTION 'Only users with role = ''client'' may be bound in client_portal_users.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_client_portal_user_role() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_client_portal_users_validate_role ON public.client_portal_users;
CREATE TRIGGER trg_client_portal_users_validate_role
  BEFORE INSERT OR UPDATE OF user_id ON public.client_portal_users
  FOR EACH ROW EXECUTE FUNCTION public.validate_client_portal_user_role();

DROP TRIGGER IF EXISTS trg_client_portal_users_updated_at ON public.client_portal_users;
CREATE TRIGGER trg_client_portal_users_updated_at
  BEFORE UPDATE ON public.client_portal_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.client_portal_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_portal_users FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_portal_users TO authenticated;
GRANT ALL PRIVILEGES ON public.client_portal_users TO service_role;

DROP POLICY IF EXISTS "Admins can manage client portal links" ON public.client_portal_users;
CREATE POLICY "Admins can manage client portal links"
  ON public.client_portal_users FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- Keep client portal bindings strictly hidden from Managers and Employees (L-2 consistency)
DROP POLICY IF EXISTS "Managers can view client portal links" ON public.client_portal_users;

DROP POLICY IF EXISTS "Client users can view own active client portal link" ON public.client_portal_users;
CREATE POLICY "Client users can view own active client portal link"
  ON public.client_portal_users FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() AND is_active = true);

-- 3. Role & Portal Access Helper Functions (SECURITY DEFINER, non-recursive)
CREATE OR REPLACE FUNCTION public.is_manager_user()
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
      AND role = 'manager'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_manager_or_admin()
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
      AND role IN ('admin', 'manager')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_client_portal_user()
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
      AND role = 'client'
  );
$$;

-- Internal company staff helper: includes admin, manager, and employee; excludes 'client'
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
      AND role IN ('admin', 'manager', 'employee')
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
      AND u.role IN ('admin', 'manager', 'employee')
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_client_as_portal_user(p_client_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.client_portal_users cpu ON cpu.user_id = u.id
    WHERE u.id = auth.uid()
      AND u.is_active = true
      AND u.role = 'client'
      AND cpu.is_active = true
      AND cpu.client_id = p_client_id
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_project_as_portal_user(p_project_id uuid)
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
      AND public.can_access_client_as_portal_user(p.client_id)
  );
$$;

-- 4. Update CRM Isolation Helpers to Grant Manager Team-Wide CRM Visibility
--    while keeping Employee assignment isolation and Client internal denial intact.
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
        u.role IN ('admin', 'manager')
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
        u.role IN ('admin', 'manager')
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
          u.role = 'manager'
          AND EXISTS (
            SELECT 1
            FROM public.emails e
            WHERE e.id = p_email_id
              AND e.client_id IS NOT NULL
          )
        )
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
          u.role = 'manager'
          AND EXISTS (
            SELECT 1
            FROM public.conversations cv
            WHERE cv.id = p_conversation_id
              AND cv.client_id IS NOT NULL
          )
        )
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

-- 5. Client-Visible Approval Controls (M-1) + Updated Write Policies
ALTER TABLE public.project_updates
  ADD COLUMN IF NOT EXISTS is_client_visible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS client_visible_approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS client_visible_approved_at timestamptz;

ALTER TABLE public.project_documents
  ADD COLUMN IF NOT EXISTS is_client_visible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS client_visible_approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS client_visible_approved_at timestamptz;

DROP POLICY IF EXISTS "Authorized company users can create clients" ON public.clients;
CREATE POLICY "Authorized company users can create clients"
  ON public.clients FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      public.is_manager_or_admin()
      AND public.is_valid_internal_assignee(assigned_employee_id)
    )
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
    (
      public.is_manager_or_admin()
      AND public.is_valid_internal_assignee(assigned_employee_id)
    )
    OR (
      public.is_active_company_user()
      AND assigned_employee_id = auth.uid()
      AND public.client_protected_fields_unchanged(id, assigned_employee_id, created_by)
    )
  );

DROP POLICY IF EXISTS "Authorized company users can create projects" ON public.projects;
CREATE POLICY "Authorized company users can create projects"
  ON public.projects FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      public.is_manager_or_admin()
      AND public.is_valid_internal_assignee(assigned_employee_id)
    )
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
    (
      public.is_manager_or_admin()
      AND public.is_valid_internal_assignee(assigned_employee_id)
    )
    OR (
      public.is_active_company_user()
      AND public.can_access_project(id)
      AND public.project_protected_fields_unchanged(id, client_id, assigned_employee_id, created_by)
    )
  );

DROP POLICY IF EXISTS "Authorized company users can add project updates" ON public.project_updates;
CREATE POLICY "Authorized company users can add project updates"
  ON public.project_updates FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_manager_or_admin()
    OR (
      public.is_active_company_user()
      AND employee_id = auth.uid()
      AND public.can_access_project(project_id)
    )
  );

DROP POLICY IF EXISTS "Authorized company users can update project updates" ON public.project_updates;
CREATE POLICY "Authorized company users can update project updates"
  ON public.project_updates FOR UPDATE
  TO authenticated
  USING (public.can_access_project(project_id))
  WITH CHECK (
    public.is_manager_or_admin()
    OR (
      public.is_active_company_user()
      AND public.can_access_project(project_id)
    )
  );

DROP POLICY IF EXISTS "Authorized company users can update project documents" ON public.project_documents;
CREATE POLICY "Authorized company users can update project documents"
  ON public.project_documents FOR UPDATE
  TO authenticated
  USING (public.can_access_project_documents(project_id))
  WITH CHECK (
    public.is_manager_or_admin()
    OR (
      public.is_active_company_user()
      AND public.can_access_project_documents(project_id)
    )
  );

DROP POLICY IF EXISTS "Authorized company users can create communication logs" ON public.communication_logs;
CREATE POLICY "Authorized company users can create communication logs"
  ON public.communication_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_manager_or_admin()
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
    public.is_manager_or_admin()
    OR (
      public.is_active_company_user()
      AND employee_id = auth.uid()
      AND public.can_access_client(client_id)
      AND (project_id IS NULL OR public.can_access_project(project_id))
    )
  );

DROP POLICY IF EXISTS "Authorized company users can create follow-ups" ON public.follow_ups;
CREATE POLICY "Authorized company users can create follow-ups"
  ON public.follow_ups FOR INSERT
  TO authenticated
  WITH CHECK (
    (
      public.is_manager_or_admin()
      AND public.is_valid_internal_assignee(assigned_employee_id)
    )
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
    (
      public.is_manager_or_admin()
      AND public.is_valid_internal_assignee(assigned_employee_id)
    )
    OR (
      public.is_active_company_user()
      AND (public.can_access_client(client_id) OR assigned_employee_id = auth.uid())
      AND (project_id IS NULL OR public.can_access_project(project_id))
      AND public.follow_up_protected_fields_unchanged(id, client_id, assigned_employee_id, created_by)
    )
  );

-- 5b. Restrict get_email_archive_storage_usage RPC to active Admins and service_role (L-6)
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
    RAISE EXCEPTION 'Administrator permissions are required to view archive storage usage.'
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

-- 6. Column-Sanitized Client Portal RPCs (NEVER expose internal_notes, notes, amount,
--    leads, internal emails, or other clients' records to role='client' accounts)
CREATE OR REPLACE FUNCTION public.get_client_portal_profile()
RETURNS TABLE (
  id uuid,
  client_code text,
  name text,
  company_name text,
  email text,
  country text,
  city text,
  phone text,
  company_address text,
  client_type text,
  status text,
  date_added date
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id,
    c.client_code,
    c.name,
    c.company_name,
    c.email,
    c.country,
    c.city,
    c.phone,
    c.company_address,
    c.client_type,
    c.status,
    c.date_added
  FROM public.clients c
  WHERE public.can_access_client_as_portal_user(c.id)
  ORDER BY c.created_at ASC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_client_portal_projects()
RETURNS TABLE (
  id uuid,
  project_code text,
  name text,
  client_id uuid,
  description text,
  category text,
  assigned_date date,
  start_date date,
  deadline date,
  delivery_date date,
  priority text,
  status text,
  progress integer,
  final_delivery_link text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.project_code,
    p.name,
    p.client_id,
    p.description,
    p.category,
    p.assigned_date,
    p.start_date,
    p.deadline,
    p.delivery_date,
    p.priority,
    p.status,
    p.progress,
    p.final_delivery_link
  FROM public.projects p
  WHERE public.can_access_client_as_portal_user(p.client_id)
  ORDER BY p.assigned_date DESC, p.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.get_client_portal_project_updates(p_project_id uuid)
RETURNS TABLE (
  id uuid,
  project_id uuid,
  status_before text,
  status_after text,
  progress_percent integer,
  update_text text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    pu.id,
    pu.project_id,
    pu.status_before,
    pu.status_after,
    pu.progress_percent,
    pu.update_text,
    pu.created_at
  FROM public.project_updates pu
  WHERE pu.project_id = p_project_id
    AND pu.is_client_visible = true
    AND public.can_access_project_as_portal_user(p_project_id)
  ORDER BY pu.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.get_client_portal_project_documents(p_project_id uuid)
RETURNS TABLE (
  id uuid,
  project_id uuid,
  file_name text,
  mime_type text,
  size_bytes bigint,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    pd.id,
    pd.project_id,
    pd.file_name,
    pd.mime_type,
    pd.size_bytes,
    pd.created_at
  FROM public.project_documents pd
  WHERE pd.project_id = p_project_id
    AND pd.is_client_visible = true
    AND public.can_access_project_as_portal_user(p_project_id)
  ORDER BY pd.created_at DESC;
$$;

-- Restrict execution privileges cleanly
REVOKE ALL ON FUNCTION public.is_manager_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_manager_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_manager_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_manager_or_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_client_portal_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_client_portal_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_active_company_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_company_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_valid_internal_assignee(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_valid_internal_assignee(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_client_as_portal_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_client_as_portal_user(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project_as_portal_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project_as_portal_user(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_client(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_client(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_email(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_email(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_conversation(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_manage_project_email_link(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_project_email_link(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_email_archive_storage_usage(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_email_archive_storage_usage(bigint, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_client_portal_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_portal_profile() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_client_portal_projects() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_portal_projects() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_client_portal_project_updates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_portal_project_updates(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_client_portal_project_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_client_portal_project_documents(uuid) TO authenticated, service_role;
