-- ============================================================================
-- Migration 012: Restore authenticated table & sequence privileges for leads
-- Preserves RLS and existing common-user policies from Migrations 002 & 009.
-- ============================================================================

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

-- Keep anonymous and PUBLIC access completely blocked
REVOKE ALL ON public.leads FROM PUBLIC, anon;

-- Grant table privileges required for RLS-scoped authenticated queries
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leads TO authenticated;
GRANT ALL PRIVILEGES ON public.leads TO service_role;

-- Allow authenticated inserts to generate lead_code, client_code, and project_code
REVOKE ALL ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq FROM PUBLIC, anon;
GRANT USAGE, SELECT ON SEQUENCE public.lead_code_seq, public.client_code_seq, public.project_code_seq TO authenticated, service_role;

-- Ensure SELECT, INSERT, UPDATE, DELETE common-user RLS policies are present
DROP POLICY IF EXISTS "Company users can view leads" ON public.leads;
CREATE POLICY "Company users can view leads"
  ON public.leads FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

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
