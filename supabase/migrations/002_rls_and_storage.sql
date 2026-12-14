-- ============================================================================
-- Phase 2: Row Level Security (RLS) & Supabase Storage Configuration
-- Confidential company records: NO anonymous or public access.
-- ============================================================================

-- Helper functions to evaluate authenticated active company users and roles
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

CREATE OR REPLACE FUNCTION public.is_active_company_user()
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
  );
$$;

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

CREATE OR REPLACE FUNCTION public.can_access_project_documents(p_project_id uuid)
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
        OR EXISTS (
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
  );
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

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_active_company_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_company_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_project_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project_documents(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_storage_project_document(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_storage_project_document(text) TO authenticated, service_role;

-- Defense-in-depth: revoke anonymous privileges on all 14 tables
REVOKE ALL ON public.users FROM anon;
REVOKE ALL ON public.clients FROM anon;
REVOKE ALL ON public.leads FROM anon;
REVOKE ALL ON public.conversations FROM anon;
REVOKE ALL ON public.emails FROM anon;
REVOKE ALL ON public.email_attachments FROM anon;
REVOKE ALL ON public.projects FROM anon;
REVOKE ALL ON public.project_updates FROM anon;
REVOKE ALL ON public.project_email_links FROM anon;
REVOKE ALL ON public.communication_logs FROM anon;
REVOKE ALL ON public.follow_ups FROM anon;
REVOKE ALL ON public.project_documents FROM anon;
REVOKE ALL ON public.activity_logs FROM anon;
REVOKE ALL ON public.email_sync_history FROM anon;

-- Enable RLS on all 14 tables
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_email_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communication_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follow_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_sync_history ENABLE ROW LEVEL SECURITY;

-- 1. users policies
DROP POLICY IF EXISTS "Active company users can view team directory" ON public.users;
CREATE POLICY "Active company users can view team directory"
  ON public.users FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Users can update own non-role profile fields" ON public.users;
CREATE POLICY "Users can update own non-role profile fields"
  ON public.users FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND public.is_active_company_user())
  WITH CHECK (
    id = auth.uid()
    AND role = public.current_user_role()
    AND is_active = true
  );

DROP POLICY IF EXISTS "Admins can manage all user profiles" ON public.users;
CREATE POLICY "Admins can manage all user profiles"
  ON public.users FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- 2. clients policies
DROP POLICY IF EXISTS "Company users can view clients" ON public.clients;
CREATE POLICY "Company users can view clients"
  ON public.clients FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can create clients" ON public.clients;
CREATE POLICY "Company users can create clients"
  ON public.clients FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can update clients" ON public.clients;
CREATE POLICY "Company users can update clients"
  ON public.clients FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Only admins can delete clients" ON public.clients;
CREATE POLICY "Only admins can delete clients"
  ON public.clients FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 3. leads policies
DROP POLICY IF EXISTS "Company users can view leads" ON public.leads;
CREATE POLICY "Company users can view leads"
  ON public.leads FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can create leads" ON public.leads;
CREATE POLICY "Company users can create leads"
  ON public.leads FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can update leads" ON public.leads;
CREATE POLICY "Company users can update leads"
  ON public.leads FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Only admins can delete leads" ON public.leads;
CREATE POLICY "Only admins can delete leads"
  ON public.leads FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 4. conversations, emails, email_attachments policies (Phase 3 Gmail data)
DROP POLICY IF EXISTS "Company users can view conversations" ON public.conversations;
CREATE POLICY "Company users can view conversations"
  ON public.conversations FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Admins can manage conversations" ON public.conversations;
CREATE POLICY "Admins can manage conversations"
  ON public.conversations FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS "Company users can view emails" ON public.emails;
CREATE POLICY "Company users can view emails"
  ON public.emails FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Admins can manage emails" ON public.emails;
CREATE POLICY "Admins can manage emails"
  ON public.emails FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS "Company users can view email attachments" ON public.email_attachments;
CREATE POLICY "Company users can view email attachments"
  ON public.email_attachments FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Admins can manage email attachments" ON public.email_attachments;
CREATE POLICY "Admins can manage email attachments"
  ON public.email_attachments FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- 5. projects policies
DROP POLICY IF EXISTS "Company users can view projects" ON public.projects;
CREATE POLICY "Company users can view projects"
  ON public.projects FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can create projects" ON public.projects;
CREATE POLICY "Company users can create projects"
  ON public.projects FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can update projects" ON public.projects;
CREATE POLICY "Company users can update projects"
  ON public.projects FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Only admins can delete projects" ON public.projects;
CREATE POLICY "Only admins can delete projects"
  ON public.projects FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 6. project_updates & project_email_links
DROP POLICY IF EXISTS "Company users can view project updates" ON public.project_updates;
CREATE POLICY "Company users can view project updates"
  ON public.project_updates FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can add project updates" ON public.project_updates;
CREATE POLICY "Company users can add project updates"
  ON public.project_updates FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can view project email links" ON public.project_email_links;
CREATE POLICY "Company users can view project email links"
  ON public.project_email_links FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can manage project email links" ON public.project_email_links;
CREATE POLICY "Company users can manage project email links"
  ON public.project_email_links FOR ALL
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

-- 7. communication_logs
DROP POLICY IF EXISTS "Company users can view communication logs" ON public.communication_logs;
CREATE POLICY "Company users can view communication logs"
  ON public.communication_logs FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can create communication logs" ON public.communication_logs;
CREATE POLICY "Company users can create communication logs"
  ON public.communication_logs FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can update communication logs" ON public.communication_logs;
CREATE POLICY "Company users can update communication logs"
  ON public.communication_logs FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

-- 8. follow_ups
DROP POLICY IF EXISTS "Company users can view follow-ups" ON public.follow_ups;
CREATE POLICY "Company users can view follow-ups"
  ON public.follow_ups FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can create follow-ups" ON public.follow_ups;
CREATE POLICY "Company users can create follow-ups"
  ON public.follow_ups FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can update follow-ups" ON public.follow_ups;
CREATE POLICY "Company users can update follow-ups"
  ON public.follow_ups FOR UPDATE
  TO authenticated
  USING (public.is_active_company_user())
  WITH CHECK (public.is_active_company_user());

-- 9. project_documents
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
    public.is_admin_user()
    OR (
      uploaded_by = auth.uid()
      AND public.can_access_project_documents(project_id)
    )
  );

DROP POLICY IF EXISTS "Only admins can delete project documents" ON public.project_documents;
CREATE POLICY "Only admins can delete project documents"
  ON public.project_documents FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 10. activity_logs & email_sync_history
DROP POLICY IF EXISTS "Company users can view activity logs" ON public.activity_logs;
CREATE POLICY "Company users can view activity logs"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can insert activity logs" ON public.activity_logs;
CREATE POLICY "Company users can insert activity logs"
  ON public.activity_logs FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_company_user());

DROP POLICY IF EXISTS "Company users can view email sync history" ON public.email_sync_history;
CREATE POLICY "Company users can view email sync history"
  ON public.email_sync_history FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Admins can manage email sync history" ON public.email_sync_history;
CREATE POLICY "Admins can manage email sync history"
  ON public.email_sync_history FOR ALL
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

-- ============================================================================
-- Private Storage Bucket for Project Documents
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'project-documents',
  'project-documents',
  false,
  26214400, -- 25 MB limit per file
  ARRAY[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'text/csv',
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/zip'
  ]
)
ON CONFLICT (id) DO NOTHING;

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

DROP POLICY IF EXISTS "Admins can delete project documents from storage" ON storage.objects;
CREATE POLICY "Admins can delete project documents from storage"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'project-documents' AND public.is_admin_user());
