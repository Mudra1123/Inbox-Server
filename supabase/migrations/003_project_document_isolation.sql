-- ============================================================================
-- Phase 2 Security Fix (Requirement #8): Project Document Access Isolation
-- Run after 001_phase2_schema.sql and 002_rls_and_storage.sql.
-- Safe and idempotent on both fresh and already-migrated Supabase databases.
-- ============================================================================

-- 1. Helper: check whether the authenticated active user can access documents
--    for a given project without causing RLS recursion.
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

-- 2. Helper: validate storage object path (<project_uuid>/<filename>) and
--    delegate authorization to can_access_project_documents().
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

  -- Object path must strictly follow "<project_uuid>/<filename>"
  IF p_object_name !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$' THEN
    RETURN false;
  END IF;

  v_project_id_text := split_part(p_object_name, '/', 1);
  RETURN public.can_access_project_documents(v_project_id_text::uuid);
END;
$$;

REVOKE ALL ON FUNCTION public.can_access_project_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project_documents(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_storage_project_document(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_storage_project_document(text) TO authenticated, service_role;

-- 3. Tighten public.project_documents RLS policies
ALTER TABLE public.project_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_documents FROM anon;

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

-- 4. Ensure project-documents bucket stays private and tighten storage.objects policies
UPDATE storage.buckets
SET public = false
WHERE id = 'project-documents';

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
