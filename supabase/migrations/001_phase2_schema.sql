-- ============================================================================
-- Phase 2: Company Inbox & CRM Portal - PostgreSQL Schema (Supabase)
-- Historical period: January 1, 2026 - June 30, 2026 + ongoing operations
-- Prepared for Phase 3 Gmail API integration
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Sequences for human-readable business codes
CREATE SEQUENCE IF NOT EXISTS public.client_code_seq START WITH 1001;
CREATE SEQUENCE IF NOT EXISTS public.lead_code_seq START WITH 1001;
CREATE SEQUENCE IF NOT EXISTS public.project_code_seq START WITH 1001;

-- Shared updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. users (application profile synced with Supabase auth.users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role text NOT NULL DEFAULT 'employee' CHECK (role IN ('admin', 'employee')),
  job_title text DEFAULT 'Account Specialist',
  avatar_initials text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_role ON public.users(role);
CREATE INDEX IF NOT EXISTS idx_users_active ON public.users(is_active);

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Automatically provision public.users row when an auth.users record is created
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_initials text;
  v_role text := 'employee';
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
  VALUES (NEW.id, LOWER(NEW.email), v_full_name, v_role, v_initials, true)
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(public.users.full_name, ''), EXCLUDED.full_name);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 2. clients
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_code text NOT NULL UNIQUE DEFAULT ('CL-' || nextval('public.client_code_seq')::text),
  name text NOT NULL,
  company_name text NOT NULL,
  email text NOT NULL,
  alternative_email text,
  country text NOT NULL DEFAULT 'Canada',
  city text,
  phone text,
  company_address text,
  client_type text NOT NULL DEFAULT 'Corporate',
  status text NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Lead', 'Contacted', 'Interested', 'Active', 'Inactive', 'Archived')),
  date_added date NOT NULL DEFAULT CURRENT_DATE,
  assigned_employee_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  internal_notes text,
  is_demo boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Prevent duplicate clients for the same email (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_email_lower_uniq
  ON public.clients (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_alt_email_lower_uniq
  ON public.clients (lower(alternative_email))
  WHERE alternative_email IS NOT NULL AND trim(alternative_email) <> '';

CREATE INDEX IF NOT EXISTS idx_clients_status ON public.clients(status);
CREATE INDEX IF NOT EXISTS idx_clients_assigned_employee ON public.clients(assigned_employee_id);
CREATE INDEX IF NOT EXISTS idx_clients_date_added ON public.clients(date_added);
CREATE INDEX IF NOT EXISTS idx_clients_company_name ON public.clients(company_name);

DROP TRIGGER IF EXISTS trg_clients_updated_at ON public.clients;
CREATE TRIGGER trg_clients_updated_at
  BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. leads
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_code text NOT NULL UNIQUE DEFAULT ('LD-' || nextval('public.lead_code_seq')::text),
  contact_name text NOT NULL,
  company_name text NOT NULL,
  email text NOT NULL,
  alternative_email text,
  phone text,
  country text NOT NULL DEFAULT 'Canada',
  city text,
  company_address text,
  client_type text NOT NULL DEFAULT 'Corporate',
  status text NOT NULL DEFAULT 'New Lead'
    CHECK (status IN ('New Lead', 'Contacted', 'Interested', 'Negotiation', 'Converted', 'Active Client')),
  source text DEFAULT 'Inbound Inquiry',
  estimated_value numeric(12,2),
  communication_notes text,
  follow_up_date date,
  assigned_employee_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  converted_client_id uuid REFERENCES public.clients(id) ON DELETE RESTRICT,
  converted_at timestamptz,
  date_added date NOT NULL DEFAULT CURRENT_DATE,
  is_demo boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_email_lower_uniq
  ON public.leads (lower(email))
  WHERE status NOT IN ('Converted', 'Active Client');
CREATE INDEX IF NOT EXISTS idx_leads_status ON public.leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_assigned_employee ON public.leads(assigned_employee_id);
CREATE INDEX IF NOT EXISTS idx_leads_follow_up_date ON public.leads(follow_up_date);
CREATE INDEX IF NOT EXISTS idx_leads_date_added ON public.leads(date_added);

DROP TRIGGER IF EXISTS trg_leads_updated_at ON public.leads;
CREATE TRIGGER trg_leads_updated_at
  BEFORE UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. conversations (Gmail thread ready for Phase 3)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid REFERENCES public.clients(id) ON DELETE RESTRICT,
  gmail_thread_id text UNIQUE,
  subject text NOT NULL,
  snippet text,
  channel text NOT NULL DEFAULT 'email',
  last_message_at timestamptz,
  message_count integer NOT NULL DEFAULT 0,
  is_unread boolean NOT NULL DEFAULT false,
  is_starred boolean NOT NULL DEFAULT false,
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversations_client_id ON public.conversations(client_id);
CREATE INDEX IF NOT EXISTS idx_conversations_last_msg ON public.conversations(last_message_at DESC);

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON public.conversations;
CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. emails (Gmail message ready for Phase 3; no fake Gmail messages)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE RESTRICT,
  client_id uuid REFERENCES public.clients(id) ON DELETE RESTRICT,
  gmail_message_id text UNIQUE,
  gmail_thread_id text,
  direction text NOT NULL CHECK (direction IN ('incoming', 'outgoing')),
  folder text NOT NULL DEFAULT 'Inbox'
    CHECK (folder IN ('Inbox', 'Sent', 'Drafts', 'Archived', 'Trash')),
  from_name text,
  from_email text NOT NULL,
  to_emails text[] NOT NULL DEFAULT '{}',
  cc_emails text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL,
  snippet text,
  body_text text,
  body_html text,
  is_unread boolean NOT NULL DEFAULT false,
  is_starred boolean NOT NULL DEFAULT false,
  sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_emails_conversation_id ON public.emails(conversation_id);
CREATE INDEX IF NOT EXISTS idx_emails_client_id ON public.emails(client_id);
CREATE INDEX IF NOT EXISTS idx_emails_sent_at ON public.emails(sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_emails_folder ON public.emails(folder);
CREATE INDEX IF NOT EXISTS idx_emails_gmail_thread_id ON public.emails(gmail_thread_id);

DROP TRIGGER IF EXISTS trg_emails_updated_at ON public.emails;
CREATE TRIGGER trg_emails_updated_at
  BEFORE UPDATE ON public.emails
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. email_attachments
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_id uuid NOT NULL REFERENCES public.emails(id) ON DELETE CASCADE,
  gmail_attachment_id text,
  file_name text NOT NULL,
  mime_type text,
  size_bytes bigint,
  storage_bucket text,
  storage_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_attachments_email_id ON public.email_attachments(email_id);

DROP TRIGGER IF EXISTS trg_email_attachments_updated_at ON public.email_attachments;
CREATE TRIGGER trg_email_attachments_updated_at
  BEFORE UPDATE ON public.email_attachments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. projects
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_code text NOT NULL UNIQUE DEFAULT ('PRJ-' || LPAD(nextval('public.project_code_seq')::text, 4, '0')),
  name text NOT NULL,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  description text,
  category text NOT NULL DEFAULT 'General',
  assigned_date date NOT NULL DEFAULT CURRENT_DATE,
  start_date date,
  deadline date,
  delivery_date date,
  priority text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
  assigned_employee_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  amount numeric(12,2),
  status text NOT NULL DEFAULT 'New'
    CHECK (status IN (
      'New', 'Assigned', 'In Progress', 'Waiting for Client',
      'Under Review', 'Revision Required', 'Completed', 'Delivered',
      'On Hold', 'Cancelled'
    )),
  progress integer NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  notes text,
  final_delivery_link text,
  is_demo boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_projects_client_id ON public.projects(client_id);
CREATE INDEX IF NOT EXISTS idx_projects_assigned_employee ON public.projects(assigned_employee_id);
CREATE INDEX IF NOT EXISTS idx_projects_status ON public.projects(status);
CREATE INDEX IF NOT EXISTS idx_projects_assigned_date ON public.projects(assigned_date);
CREATE INDEX IF NOT EXISTS idx_projects_deadline ON public.projects(deadline);
CREATE INDEX IF NOT EXISTS idx_projects_delivery_date ON public.projects(delivery_date);

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. project_updates
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  employee_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  status_before text,
  status_after text,
  progress_percent integer CHECK (progress_percent >= 0 AND progress_percent <= 100),
  update_text text NOT NULL,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_updates_project_id ON public.project_updates(project_id);
CREATE INDEX IF NOT EXISTS idx_project_updates_created_at ON public.project_updates(created_at DESC);

DROP TRIGGER IF EXISTS trg_project_updates_updated_at ON public.project_updates;
CREATE TRIGGER trg_project_updates_updated_at
  BEFORE UPDATE ON public.project_updates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. project_email_links (Many-to-many between projects and conversations)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_email_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  linked_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_project_email_links_project ON public.project_email_links(project_id);
CREATE INDEX IF NOT EXISTS idx_project_email_links_conv ON public.project_email_links(conversation_id);

DROP TRIGGER IF EXISTS trg_project_email_links_updated_at ON public.project_email_links;
CREATE TRIGGER trg_project_email_links_updated_at
  BEFORE UPDATE ON public.project_email_links
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. communication_logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  employee_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  communication_type text NOT NULL
    CHECK (communication_type IN ('Email', 'Phone Call', 'Meeting', 'WhatsApp', 'Other')),
  subject text NOT NULL,
  description text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  follow_up_required boolean NOT NULL DEFAULT false,
  follow_up_date date,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_comm_logs_client_id ON public.communication_logs(client_id);
CREATE INDEX IF NOT EXISTS idx_comm_logs_project_id ON public.communication_logs(project_id);
CREATE INDEX IF NOT EXISTS idx_comm_logs_employee_id ON public.communication_logs(employee_id);
CREATE INDEX IF NOT EXISTS idx_comm_logs_occurred_at ON public.communication_logs(occurred_at DESC);

DROP TRIGGER IF EXISTS trg_communication_logs_updated_at ON public.communication_logs;
CREATE TRIGGER trg_communication_logs_updated_at
  BEFORE UPDATE ON public.communication_logs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 11. follow_ups
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.follow_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  communication_log_id uuid REFERENCES public.communication_logs(id) ON DELETE SET NULL,
  assigned_employee_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  title text NOT NULL,
  description text,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Completed', 'Cancelled')),
  completed_at timestamptz,
  completed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  is_demo boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_client_id ON public.follow_ups(client_id);
CREATE INDEX IF NOT EXISTS idx_follow_ups_employee_id ON public.follow_ups(assigned_employee_id);
CREATE INDEX IF NOT EXISTS idx_follow_ups_due_date ON public.follow_ups(due_date);
CREATE INDEX IF NOT EXISTS idx_follow_ups_status ON public.follow_ups(status);

DROP TRIGGER IF EXISTS trg_follow_ups_updated_at ON public.follow_ups;
CREATE TRIGGER trg_follow_ups_updated_at
  BEFORE UPDATE ON public.follow_ups
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 12. project_documents (metadata for Supabase Storage files)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  uploaded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  file_name text NOT NULL,
  mime_type text,
  size_bytes bigint,
  storage_bucket text NOT NULL DEFAULT 'project-documents',
  storage_path text NOT NULL UNIQUE,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_documents_project_id ON public.project_documents(project_id);

DROP TRIGGER IF EXISTS trg_project_documents_updated_at ON public.project_documents;
CREATE TRIGGER trg_project_documents_updated_at
  BEFORE UPDATE ON public.project_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 13. activity_logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  actor_email text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_actor_id ON public.activity_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_entity ON public.activity_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON public.activity_logs(created_at DESC);

DROP TRIGGER IF EXISTS trg_activity_logs_updated_at ON public.activity_logs;
CREATE TRIGGER trg_activity_logs_updated_at
  BEFORE UPDATE ON public.activity_logs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 14. email_sync_history (Phase 3 Gmail sync preparation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_sync_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  gmail_account_email text,
  sync_type text NOT NULL DEFAULT 'incremental' CHECK (sync_type IN ('full_backfill', 'incremental', 'manual')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  last_history_id text,
  messages_fetched integer NOT NULL DEFAULT 0,
  threads_processed integer NOT NULL DEFAULT 0,
  clients_matched integer NOT NULL DEFAULT 0,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_sync_history_started_at ON public.email_sync_history(started_at DESC);

DROP TRIGGER IF EXISTS trg_email_sync_history_updated_at ON public.email_sync_history;
CREATE TRIGGER trg_email_sync_history_updated_at
  BEFORE UPDATE ON public.email_sync_history
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Phase 3 Helper Function: Match client by primary or alternative email
-- Prevents duplicate clients when multiple Gmail messages arrive
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_client_by_email(p_email text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT id
  FROM public.clients
  WHERE lower(email) = lower(trim(p_email))
     OR lower(alternative_email) = lower(trim(p_email))
  ORDER BY created_at ASC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.match_client_by_email(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_client_by_email(text) TO authenticated, service_role;
