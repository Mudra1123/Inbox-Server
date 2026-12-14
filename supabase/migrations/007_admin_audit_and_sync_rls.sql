-- ============================================================================
-- Migration 007: Admin Promotion + Admin-Only Audit Logs & Sync History RLS
-- Run after 001–006. Idempotent; does not modify 001–006 or other users.
-- ============================================================================

-- 1. Promote existing employee account tejaspatel@tejaskpaisoftware.com to 'admin'
--    preserving exact UUID, auth.users identity, profile fields, and records.
DO $$
DECLARE
  v_target_id uuid := 'fc62ebc7-6798-4063-9ec1-6aaa6a633193';
  v_prev_role text;
BEGIN
  SELECT role INTO v_prev_role
  FROM public.users
  WHERE id = v_target_id
    AND LOWER(email) = 'tejaspatel@tejaskpaisoftware.com';

  IF v_prev_role IS NOT NULL AND v_prev_role <> 'admin' THEN
    UPDATE public.users
    SET role = 'admin',
        is_active = true
    WHERE id = v_target_id
      AND LOWER(email) = 'tejaspatel@tejaskpaisoftware.com';

    INSERT INTO public.activity_logs (
      actor_id,
      actor_email,
      action,
      entity_type,
      entity_id,
      summary,
      metadata
    )
    VALUES (
      v_target_id,
      'tejaspatel@tejaskpaisoftware.com',
      'user.promoted_to_admin',
      'user',
      v_target_id,
      'Promoted existing employee tejaspatel@tejaskpaisoftware.com to admin',
      jsonb_build_object('previous_role', v_prev_role, 'new_role', 'admin')
    );
  END IF;
END $$;

-- 2. Restrict activity_logs SELECT to active administrators only (preventing
--    employees from reading cross-company audit history), while keeping
--    company-user audit log insertion intact without actor spoofing.
DROP POLICY IF EXISTS "Company users can view activity logs" ON public.activity_logs;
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

-- 3. Restrict email_sync_history SELECT to active administrators only.
DROP POLICY IF EXISTS "Company users can view email sync history" ON public.email_sync_history;
DROP POLICY IF EXISTS "Admins can view email sync history" ON public.email_sync_history;
CREATE POLICY "Admins can view email sync history"
  ON public.email_sync_history FOR SELECT
  TO authenticated
  USING (public.is_admin_user());
