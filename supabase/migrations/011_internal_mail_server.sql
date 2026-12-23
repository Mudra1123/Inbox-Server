-- ============================================================================
-- Migration 011: Internal Mail Server Manager & Company Email System (Phase A)
--
-- PURPOSE:
--   Add database tables, private storage, non-recursive RLS policies, audit-ready
--   constraints, idempotent delivery tracking, inbound webhook preparation,
--   orphaned-attachment cleanup tracking, and atomic per-mailbox 5 GB quota
--   enforcement for internal company mailboxes on tejaskpai.com.
--
-- PROTECTION GUARANTEES:
--   - Does NOT modify migrations 001–010 or apply migration 008.
--   - Does NOT modify existing users, CRM, Gmail archive, OAuth, or 5 GB Gmail
--     archive quota tables/policies.
--   - Preserves the common-user architecture (users.role IN ('admin', 'employee')).
--   - Stores ZERO SMTP passwords, API keys, or OAuth secrets in the database.
--   - External sending & receiving remain DISABLED initially (internal_only).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. public.mail_server_settings (Non-secret administrative configuration only)
--    Created before internal_mailboxes so mailbox domain validation can read
--    the configured company default domain.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_server_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key text NOT NULL UNIQUE DEFAULT 'default'
    CHECK (setting_key = 'default'),
  default_domain text NOT NULL DEFAULT 'tejaskpai.com'
    CHECK (default_domain = LOWER(TRIM(default_domain)) AND default_domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  default_quota_bytes bigint NOT NULL DEFAULT 5368709120 CHECK (default_quota_bytes > 0),
  transport_mode text NOT NULL DEFAULT 'internal_only'
    CHECK (transport_mode IN ('internal_only', 'smtp', 'provider_api', 'gmail_send')),
  external_sending_enabled boolean NOT NULL DEFAULT false,
  external_receiving_enabled boolean NOT NULL DEFAULT false,
  allow_employee_external_send boolean NOT NULL DEFAULT false,
  inbound_routing_mode text NOT NULL DEFAULT 'disabled'
    CHECK (inbound_routing_mode IN ('disabled', 'webhook_verified')),
  tls_verified boolean NOT NULL DEFAULT false,
  connection_status text NOT NULL DEFAULT 'Internal Only',
  last_verified_at timestamptz,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_mail_server_settings_updated_at ON public.mail_server_settings;
CREATE TRIGGER trg_mail_server_settings_updated_at
  BEFORE UPDATE ON public.mail_server_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.mail_server_settings (
  setting_key,
  default_domain,
  default_quota_bytes,
  transport_mode,
  external_sending_enabled,
  external_receiving_enabled,
  allow_employee_external_send,
  inbound_routing_mode,
  tls_verified,
  connection_status
)
VALUES (
  'default',
  'tejaskpai.com',
  5368709120,
  'internal_only',
  false,
  false,
  false,
  'disabled',
  false,
  'Internal Only'
)
ON CONFLICT (setting_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. public.internal_mailboxes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.internal_mailboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(TRIM(display_name)) >= 2),
  account_type text NOT NULL DEFAULT 'employee'
    CHECK (account_type IN ('admin', 'employee', 'student')),
  local_part text NOT NULL
    CHECK (local_part ~ '^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$' AND position('..' in local_part) = 0),
  domain text NOT NULL DEFAULT 'tejaskpai.com'
    CHECK (domain = LOWER(TRIM(domain)) AND domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  email_address text NOT NULL UNIQUE
    CHECK (
      email_address = LOWER(TRIM(email_address))
      AND position('@' in email_address) > 1
      AND email_address = local_part || '@' || domain
    ),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'revoked')),
  quota_bytes bigint NOT NULL DEFAULT 5368709120 CHECK (quota_bytes > 0), -- 5 GB
  provisioned_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  suspended_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_internal_mailboxes_email_lower
  ON public.internal_mailboxes (LOWER(email_address));
CREATE INDEX IF NOT EXISTS idx_internal_mailboxes_user_id
  ON public.internal_mailboxes (user_id);
CREATE INDEX IF NOT EXISTS idx_internal_mailboxes_status
  ON public.internal_mailboxes (status);

-- Enforce configured company domain (@tejaskpai.com) and account_type consistency
CREATE OR REPLACE FUNCTION public.normalize_internal_mailbox_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_configured_domain text;
  v_user_role text;
  v_user_active boolean;
BEGIN
  SELECT LOWER(TRIM(s.default_domain))
  INTO v_configured_domain
  FROM public.mail_server_settings s
  WHERE s.setting_key = 'default';

  v_configured_domain := COALESCE(NULLIF(v_configured_domain, ''), 'tejaskpai.com');

  NEW.local_part := LOWER(TRIM(NEW.local_part));
  NEW.domain := LOWER(TRIM(COALESCE(NULLIF(NEW.domain, ''), v_configured_domain)));

  IF NEW.domain <> v_configured_domain THEN
    RAISE EXCEPTION 'Internal mailbox domain (%) must match configured company domain (%)',
      NEW.domain, v_configured_domain
      USING ERRCODE = '23514';
  END IF;

  NEW.email_address := NEW.local_part || '@' || NEW.domain;
  NEW.display_name := TRIM(NEW.display_name);

  SELECT u.role, u.is_active
  INTO v_user_role, v_user_active
  FROM public.users u
  WHERE u.id = NEW.user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user % does not exist', NEW.user_id
      USING ERRCODE = 'P0002';
  END IF;

  IF TG_OP = 'INSERT' AND v_user_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Cannot provision internal mailbox for inactive user %', NEW.user_id
      USING ERRCODE = '42501';
  END IF;

  IF v_user_role = 'admin' AND NEW.account_type <> 'admin' THEN
    RAISE EXCEPTION 'Admin user mailbox must use account_type = admin'
      USING ERRCODE = '23514';
  ELSIF v_user_role <> 'admin' AND NEW.account_type = 'admin' THEN
    RAISE EXCEPTION 'Non-admin user cannot be assigned account_type = admin'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'suspended' AND NEW.suspended_at IS NULL THEN
    NEW.suspended_at := now();
  ELSIF NEW.status = 'active' THEN
    NEW.suspended_at := NULL;
    NEW.revoked_at := NULL;
  ELSIF NEW.status = 'revoked' AND NEW.revoked_at IS NULL THEN
    NEW.revoked_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_internal_mailboxes_normalize ON public.internal_mailboxes;
CREATE TRIGGER trg_internal_mailboxes_normalize
  BEFORE INSERT OR UPDATE ON public.internal_mailboxes
  FOR EACH ROW EXECUTE FUNCTION public.normalize_internal_mailbox_fields();

DROP TRIGGER IF EXISTS trg_internal_mailboxes_updated_at ON public.internal_mailboxes;
CREATE TRIGGER trg_internal_mailboxes_updated_at
  BEFORE UPDATE ON public.internal_mailboxes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. public.mail_messages (Canonical message & draft records; BCC separated)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL DEFAULT gen_random_uuid(),
  parent_message_id uuid REFERENCES public.mail_messages(id) ON DELETE SET NULL,
  sender_mailbox_id uuid REFERENCES public.internal_mailboxes(id) ON DELETE SET NULL,
  sender_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  from_name text,
  from_email text NOT NULL CHECK (from_email = LOWER(TRIM(from_email)) AND position('@' in from_email) > 1),
  to_emails text[] NOT NULL DEFAULT '{}',
  cc_emails text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL DEFAULT '(No subject)',
  snippet text,
  body_text text NOT NULL DEFAULT '',
  body_html text,
  raw_size_bytes bigint NOT NULL DEFAULT 0 CHECK (raw_size_bytes >= 0),
  source_channel text NOT NULL DEFAULT 'internal'
    CHECK (source_channel IN ('internal', 'inbound_provider')),
  external_provider_event_id text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'queued', 'sent', 'partially_failed', 'failed')),
  is_draft boolean NOT NULL DEFAULT true,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mail_messages_thread_id ON public.mail_messages (thread_id);
CREATE INDEX IF NOT EXISTS idx_mail_messages_parent_id ON public.mail_messages (parent_message_id);
CREATE INDEX IF NOT EXISTS idx_mail_messages_sender_mailbox ON public.mail_messages (sender_mailbox_id);
CREATE INDEX IF NOT EXISTS idx_mail_messages_sender_user ON public.mail_messages (sender_user_id);
CREATE INDEX IF NOT EXISTS idx_mail_messages_sent_at ON public.mail_messages (sent_at DESC NULLS LAST);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_messages_provider_event_uniq
  ON public.mail_messages (external_provider_event_id)
  WHERE external_provider_event_id IS NOT NULL;

-- H-1 & H-2: Derive sender identity from active internal mailbox and compute raw_size_bytes server-side
CREATE OR REPLACE FUNCTION public.enforce_mail_message_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mb public.internal_mailboxes%ROWTYPE;
BEGIN
  NEW.to_emails := COALESCE(NEW.to_emails, '{}'::text[]);
  NEW.cc_emails := COALESCE(NEW.cc_emails, '{}'::text[]);
  NEW.raw_size_bytes := GREATEST(
    0,
    octet_length(COALESCE(NEW.body_text, '')) + octet_length(COALESCE(NEW.body_html, ''))
  );

  IF NEW.is_draft = true AND NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'Draft messages must have status = draft'
      USING ERRCODE = '23514';
  ELSIF NEW.is_draft = false AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'Non-draft messages cannot have status = draft'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_draft = false AND NEW.is_draft = true THEN
      RAISE EXCEPTION 'Sent or queued messages cannot revert to draft'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.source_channel IS DISTINCT FROM OLD.source_channel THEN
      RAISE EXCEPTION 'Message source_channel is immutable'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.sender_mailbox_id IS NOT NULL AND NEW.sender_mailbox_id IS DISTINCT FROM OLD.sender_mailbox_id THEN
      RAISE EXCEPTION 'Message sender_mailbox_id is immutable'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.sender_user_id IS NOT NULL AND NEW.sender_user_id IS DISTINCT FROM OLD.sender_user_id THEN
      RAISE EXCEPTION 'Message sender_user_id is immutable'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.source_channel = 'internal' THEN
    IF NEW.sender_mailbox_id IS NULL THEN
      RAISE EXCEPTION 'Internal mail messages require sender_mailbox_id'
        USING ERRCODE = '23502';
    END IF;

    SELECT * INTO v_mb
    FROM public.internal_mailboxes
    WHERE id = NEW.sender_mailbox_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Sender mailbox % not found', NEW.sender_mailbox_id
        USING ERRCODE = 'P0002';
    END IF;

    IF v_mb.status <> 'active' AND (
      TG_OP = 'INSERT'
      OR OLD.is_draft = true
      OR NEW.sender_mailbox_id IS DISTINCT FROM OLD.sender_mailbox_id
    ) THEN
      RAISE EXCEPTION 'Sender mailbox % is not active (%)', NEW.sender_mailbox_id, v_mb.status
        USING ERRCODE = '42501';
    END IF;

    IF NEW.sender_user_id IS NULL THEN
      NEW.sender_user_id := v_mb.user_id;
    ELSIF NEW.sender_user_id <> v_mb.user_id THEN
      RAISE EXCEPTION 'Message sender_user_id must match sender mailbox owner'
        USING ERRCODE = '42501';
    END IF;

    -- Unconditionally derive sender identity from canonical active mailbox
    NEW.from_email := v_mb.email_address;
    NEW.from_name := v_mb.display_name;
  ELSE
    IF NEW.is_draft = true THEN
      RAISE EXCEPTION 'Inbound provider messages cannot be saved as drafts'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.external_provider_event_id IS NULL THEN
      RAISE EXCEPTION 'Inbound provider messages require external_provider_event_id'
        USING ERRCODE = '23502';
    END IF;
    IF NEW.sender_mailbox_id IS NOT NULL OR NEW.sender_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'Inbound provider messages cannot impersonate internal sender identities'
        USING ERRCODE = '42501';
    END IF;

    NEW.from_email := LOWER(TRIM(NEW.from_email));
    NEW.from_name := NULLIF(TRIM(COALESCE(NEW.from_name, '')), '');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mail_messages_integrity ON public.mail_messages;
CREATE TRIGGER trg_mail_messages_integrity
  BEFORE INSERT OR UPDATE ON public.mail_messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_mail_message_integrity();

DROP TRIGGER IF EXISTS trg_mail_messages_updated_at ON public.mail_messages;
CREATE TRIGGER trg_mail_messages_updated_at
  BEFORE UPDATE ON public.mail_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. public.mail_message_bcc (M-1: Isolated BCC recipients, sender/admin only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_message_bcc (
  message_id uuid PRIMARY KEY REFERENCES public.mail_messages(id) ON DELETE CASCADE,
  bcc_emails text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_mail_message_bcc_updated_at ON public.mail_message_bcc;
CREATE TRIGGER trg_mail_message_bcc_updated_at
  BEFORE UPDATE ON public.mail_message_bcc
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. public.mail_mailbox_items (Per-mailbox Inbox/Sent/Drafts/Trash state)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_mailbox_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mailbox_id uuid NOT NULL REFERENCES public.internal_mailboxes(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.mail_messages(id) ON DELETE CASCADE,
  folder text NOT NULL CHECK (folder IN ('Inbox', 'Sent', 'Drafts', 'Trash')),
  recipient_role text NOT NULL DEFAULT 'to'
    CHECK (recipient_role IN ('sender', 'draft', 'to', 'cc', 'bcc')),
  is_unread boolean NOT NULL DEFAULT false,
  is_starred boolean NOT NULL DEFAULT false,
  is_archived boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_mail_mailbox_item_role UNIQUE (mailbox_id, message_id, recipient_role),
  CONSTRAINT chk_mail_item_folder_role CHECK (
    (recipient_role = 'sender' AND folder IN ('Sent', 'Trash'))
    OR (recipient_role = 'draft' AND folder IN ('Drafts', 'Trash'))
    OR (recipient_role IN ('to', 'cc', 'bcc') AND folder IN ('Inbox', 'Trash'))
  )
);

CREATE INDEX IF NOT EXISTS idx_mail_items_mailbox_folder
  ON public.mail_mailbox_items (mailbox_id, folder, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mail_items_unread
  ON public.mail_mailbox_items (mailbox_id, is_unread)
  WHERE is_unread = true;
CREATE INDEX IF NOT EXISTS idx_mail_items_message_id
  ON public.mail_mailbox_items (message_id);

-- M-2: Block delivering drafts to Inbox/Sent and block delivery into inactive mailboxes
CREATE OR REPLACE FUNCTION public.validate_mail_mailbox_item_delivery()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mb_status text;
  v_msg_is_draft boolean;
  v_msg_sender_mailbox_id uuid;
BEGIN
  SELECT mb.status INTO v_mb_status
  FROM public.internal_mailboxes mb
  WHERE mb.id = NEW.mailbox_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mailbox % not found', NEW.mailbox_id
      USING ERRCODE = 'P0002';
  END IF;

  IF TG_OP = 'INSERT' AND v_mb_status <> 'active' THEN
    RAISE EXCEPTION 'Cannot insert mailbox items into % mailbox %', v_mb_status, NEW.mailbox_id
      USING ERRCODE = '42501';
  END IF;

  SELECT m.is_draft, m.sender_mailbox_id
  INTO v_msg_is_draft, v_msg_sender_mailbox_id
  FROM public.mail_messages m
  WHERE m.id = NEW.message_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message % not found', NEW.message_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_msg_is_draft = true THEN
    IF NEW.folder IN ('Inbox', 'Sent') OR NEW.recipient_role <> 'draft' THEN
      RAISE EXCEPTION 'Draft messages cannot be placed in Inbox or Sent folders'
        USING ERRCODE = '23514';
    END IF;
    IF v_msg_sender_mailbox_id IS DISTINCT FROM NEW.mailbox_id THEN
      RAISE EXCEPTION 'Draft items must belong to the sender mailbox'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.folder = 'Drafts' OR NEW.recipient_role = 'draft' THEN
      RAISE EXCEPTION 'Non-draft messages cannot use Drafts folder or draft role'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.recipient_role = 'sender' AND v_msg_sender_mailbox_id IS DISTINCT FROM NEW.mailbox_id THEN
      RAISE EXCEPTION 'Sender mailbox items must belong to the message sender mailbox'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mail_mailbox_items_validate ON public.mail_mailbox_items;
CREATE TRIGGER trg_mail_mailbox_items_validate
  BEFORE INSERT OR UPDATE ON public.mail_mailbox_items
  FOR EACH ROW EXECUTE FUNCTION public.validate_mail_mailbox_item_delivery();

DROP TRIGGER IF EXISTS trg_mail_mailbox_items_updated_at ON public.mail_mailbox_items;
CREATE TRIGGER trg_mail_mailbox_items_updated_at
  BEFORE UPDATE ON public.mail_mailbox_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. public.mail_attachments & public.mail_storage_cleanup_queue
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.mail_messages(id) ON DELETE CASCADE,
  uploaded_by_mailbox_id uuid REFERENCES public.internal_mailboxes(id) ON DELETE SET NULL,
  uploaded_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  file_name text NOT NULL CHECK (char_length(TRIM(file_name)) >= 1),
  safe_file_name text NOT NULL CHECK (char_length(TRIM(safe_file_name)) >= 1),
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 26214400), -- max 25 MB/file
  checksum_sha256 text,
  is_validated boolean NOT NULL DEFAULT false,
  validation_status text NOT NULL DEFAULT 'pending'
    CHECK (validation_status IN ('pending', 'passed', 'rejected')),
  storage_bucket text NOT NULL DEFAULT 'mailbox-attachments'
    CHECK (storage_bucket = 'mailbox-attachments'),
  storage_path text NOT NULL UNIQUE
    CHECK (storage_path ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$' AND position('..' in storage_path) = 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mail_attachments_message_id
  ON public.mail_attachments (message_id);
CREATE INDEX IF NOT EXISTS idx_mail_attachments_mailbox_id
  ON public.mail_attachments (uploaded_by_mailbox_id);

DROP TRIGGER IF EXISTS trg_mail_attachments_updated_at ON public.mail_attachments;
CREATE TRIGGER trg_mail_attachments_updated_at
  BEFORE UPDATE ON public.mail_attachments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- M-3: Queue storage object paths for backend service_role Storage API removal whenever
--      attachments are deleted directly or via cascade delete on mail_messages.
CREATE TABLE IF NOT EXISTS public.mail_storage_cleanup_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid,
  message_id uuid,
  storage_bucket text NOT NULL DEFAULT 'mailbox-attachments',
  storage_path text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_mail_storage_cleanup_status
  ON public.mail_storage_cleanup_queue (status, created_at);

CREATE OR REPLACE FUNCTION public.enqueue_mail_attachment_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.mail_storage_cleanup_queue (
    attachment_id,
    message_id,
    storage_bucket,
    storage_path,
    status
  )
  VALUES (
    OLD.id,
    OLD.message_id,
    OLD.storage_bucket,
    OLD.storage_path,
    'pending'
  );
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_mail_attachments_enqueue_cleanup ON public.mail_attachments;
CREATE TRIGGER trg_mail_attachments_enqueue_cleanup
  AFTER DELETE ON public.mail_attachments
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_mail_attachment_cleanup();

-- ----------------------------------------------------------------------------
-- 7. public.mail_deliveries (Idempotent internal + future external tracking)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.mail_messages(id) ON DELETE CASCADE,
  recipient_mailbox_id uuid REFERENCES public.internal_mailboxes(id) ON DELETE SET NULL,
  recipient_email text NOT NULL CHECK (recipient_email = LOWER(TRIM(recipient_email)) AND position('@' in recipient_email) > 1),
  delivery_scope text NOT NULL DEFAULT 'internal'
    CHECK (delivery_scope IN ('internal', 'external')),
  delivery_channel text NOT NULL DEFAULT 'internal_portal'
    CHECK (delivery_channel IN ('internal_portal', 'smtp', 'provider_api', 'gmail_send')),
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'skipped_suspended', 'deferred_disabled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  provider_message_id text,
  last_error text,
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_deliveries_msg_recipient_scope_uniq
  ON public.mail_deliveries (message_id, LOWER(recipient_email), delivery_scope);
CREATE INDEX IF NOT EXISTS idx_mail_deliveries_status
  ON public.mail_deliveries (status, delivery_scope);
CREATE INDEX IF NOT EXISTS idx_mail_deliveries_mailbox_id
  ON public.mail_deliveries (recipient_mailbox_id);

-- M-2: Validate delivery invariants (no drafts delivered; no active delivery to suspended/revoked mailboxes)
CREATE OR REPLACE FUNCTION public.validate_mail_delivery_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_msg_is_draft boolean;
  v_mb_status text;
  v_mb_email text;
  v_ext_sending boolean;
BEGIN
  NEW.recipient_email := LOWER(TRIM(NEW.recipient_email));

  SELECT m.is_draft INTO v_msg_is_draft
  FROM public.mail_messages m
  WHERE m.id = NEW.message_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message % not found', NEW.message_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_msg_is_draft = true THEN
    RAISE EXCEPTION 'Draft messages cannot be queued or recorded in mail_deliveries'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.delivery_scope = 'internal' THEN
    IF NEW.recipient_mailbox_id IS NULL THEN
      RAISE EXCEPTION 'Internal delivery requires recipient_mailbox_id'
        USING ERRCODE = '23502';
    END IF;

    SELECT mb.status, LOWER(mb.email_address)
    INTO v_mb_status, v_mb_email
    FROM public.internal_mailboxes mb
    WHERE mb.id = NEW.recipient_mailbox_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recipient mailbox % not found', NEW.recipient_mailbox_id
        USING ERRCODE = 'P0002';
    END IF;

    IF v_mb_email <> NEW.recipient_email THEN
      RAISE EXCEPTION 'Delivery recipient_email (%) must match mailbox email (%)',
        NEW.recipient_email, v_mb_email
        USING ERRCODE = '23514';
    END IF;

    IF v_mb_status <> 'active' AND NEW.status IN ('pending', 'sent') THEN
      RAISE EXCEPTION 'Cannot deliver internal mail to % mailbox %',
        v_mb_status, NEW.recipient_mailbox_id
        USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.delivery_scope = 'external' AND NEW.status IN ('pending', 'sent') THEN
    SELECT s.external_sending_enabled INTO v_ext_sending
    FROM public.mail_server_settings s
    WHERE s.setting_key = 'default';

    IF v_ext_sending IS NOT TRUE THEN
      RAISE EXCEPTION 'External email sending is disabled in mail_server_settings'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mail_deliveries_validate ON public.mail_deliveries;
CREATE TRIGGER trg_mail_deliveries_validate
  BEFORE INSERT OR UPDATE ON public.mail_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.validate_mail_delivery_record();

DROP TRIGGER IF EXISTS trg_mail_deliveries_updated_at ON public.mail_deliveries;
CREATE TRIGGER trg_mail_deliveries_updated_at
  BEFORE UPDATE ON public.mail_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. public.inbound_mail_events (External inbound webhook prep; disabled initially)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inbound_mail_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_name text NOT NULL,
  provider_event_id text NOT NULL,
  recipient_email text NOT NULL CHECK (recipient_email = LOWER(TRIM(recipient_email))),
  target_mailbox_id uuid REFERENCES public.internal_mailboxes(id) ON DELETE SET NULL,
  routed_message_id uuid REFERENCES public.mail_messages(id) ON DELETE SET NULL,
  signature_verified boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN (
      'received',
      'routed',
      'duplicate',
      'rejected_disabled',
      'rejected_unverified',
      'rejected_suspended',
      'unmatched_recipient',
      'failed'
    )),
  error_message text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_inbound_mail_provider_event UNIQUE (provider_name, provider_event_id)
);

CREATE INDEX IF NOT EXISTS idx_inbound_mail_events_status
  ON public.inbound_mail_events (status, received_at DESC);

DROP TRIGGER IF EXISTS trg_inbound_mail_events_updated_at ON public.inbound_mail_events;
CREATE TRIGGER trg_inbound_mail_events_updated_at
  BEFORE UPDATE ON public.inbound_mail_events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. public.mail_storage_reservations (Atomic per-mailbox 5 GB quota locks)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mail_storage_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mailbox_id uuid NOT NULL REFERENCES public.internal_mailboxes(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.mail_messages(id) ON DELETE SET NULL,
  baseline_bytes bigint NOT NULL DEFAULT 0 CHECK (baseline_bytes >= 0),
  reserved_bytes bigint NOT NULL CHECK (reserved_bytes >= 0),
  actual_bytes bigint CHECK (actual_bytes IS NULL OR actual_bytes >= 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'committed', 'released')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mail_storage_res_mailbox_status
  ON public.mail_storage_reservations (mailbox_id, status, expires_at);

DROP TRIGGER IF EXISTS trg_mail_storage_reservations_updated_at ON public.mail_storage_reservations;
CREATE TRIGGER trg_mail_storage_reservations_updated_at
  BEFORE UPDATE ON public.mail_storage_reservations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- M-4: Durable idempotency pre-claims for concurrent serverless send protection
CREATE TABLE IF NOT EXISTS public.mail_send_idempotency_keys (
  idempotency_key text PRIMARY KEY,
  sender_mailbox_id uuid NOT NULL REFERENCES public.internal_mailboxes(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.mail_messages(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_mail_send_idem_expires
  ON public.mail_send_idempotency_keys (expires_at);

-- M-3: Shared PostgreSQL sliding/fixed window rate limits across Vercel instances
CREATE TABLE IF NOT EXISTS public.mail_rate_limit_hits (
  bucket_key text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 1 CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 10. Security & Directory Helper Functions (Non-recursive SECURITY DEFINER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_mailbox_owner(p_mailbox_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_mailbox_id IS NOT NULL
     AND public.is_active_company_user()
     AND EXISTS (
       SELECT 1
       FROM public.internal_mailboxes m
       WHERE m.id = p_mailbox_id
         AND m.user_id = auth.uid()
         AND m.status = 'active'
     );
$$;

CREATE OR REPLACE FUNCTION public.can_access_mail_message(p_message_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_message_id IS NOT NULL
     AND public.is_active_company_user()
     AND (
       public.is_admin_user()
       OR EXISTS (
         SELECT 1
         FROM public.mail_mailbox_items mi
         JOIN public.internal_mailboxes mb ON mb.id = mi.mailbox_id
         WHERE mi.message_id = p_message_id
           AND mb.user_id = auth.uid()
           AND mb.status = 'active'
       )
       OR EXISTS (
         SELECT 1
         FROM public.mail_messages msg
         JOIN public.internal_mailboxes mb ON mb.id = msg.sender_mailbox_id
         WHERE msg.id = p_message_id
           AND msg.is_draft = true
           AND msg.sender_user_id = auth.uid()
           AND mb.user_id = auth.uid()
           AND mb.status = 'active'
       )
     );
$$;

CREATE OR REPLACE FUNCTION public.mail_item_identity_unchanged(
  p_item_id uuid,
  p_mailbox_id uuid,
  p_message_id uuid,
  p_recipient_role text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.mail_mailbox_items mi
    WHERE mi.id = p_item_id
      AND mi.mailbox_id = p_mailbox_id
      AND mi.message_id = p_message_id
      AND mi.recipient_role = p_recipient_role
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_mailbox_storage_object(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_message_id_text text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_company_user() THEN
    RETURN false;
  END IF;

  IF p_object_name IS NULL OR position('..' in p_object_name) > 0 THEN
    RETURN false;
  END IF;

  -- Strict path pattern: "<message_uuid>/<safe_filename>"
  IF p_object_name !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$' THEN
    RETURN false;
  END IF;

  IF public.is_admin_user() THEN
    RETURN true;
  END IF;

  v_message_id_text := split_part(p_object_name, '/', 1);
  RETURN public.can_access_mail_message(v_message_id_text::uuid);
END;
$$;

-- Drop obsolete direct-upload storage helper (H-2: uploads are backend service_role only)
DROP FUNCTION IF EXISTS public.can_upload_mailbox_storage_object(text);

-- M-1: Isolated BCC accessor backed by public.mail_message_bcc
CREATE OR REPLACE FUNCTION public.get_mail_message_bcc(p_message_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT b.bcc_emails
      FROM public.mail_message_bcc b
      JOIN public.mail_messages m ON m.id = b.message_id
      WHERE b.message_id = p_message_id
        AND (
          public.is_admin_user()
          OR (
            m.sender_user_id = auth.uid()
            AND public.is_active_mailbox_owner(m.sender_mailbox_id)
          )
        )
    ),
    '{}'::text[]
  );
$$;

-- L-1: Safe recipient autocomplete directory returning minimal non-sensitive fields only
CREATE OR REPLACE FUNCTION public.list_active_mailbox_directory()
RETURNS TABLE (
  id uuid,
  display_name text,
  email_address text,
  account_type text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_active_company_user() THEN
    RAISE EXCEPTION 'Active company account required to view mailbox directory'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    m.id,
    m.display_name,
    m.email_address,
    m.account_type
  FROM public.internal_mailboxes m
  WHERE m.status = 'active'
  ORDER BY m.display_name ASC, m.email_address ASC;
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. Atomic Per-Mailbox 5 GB Storage Quota & Summary RPCs
--     CANONICAL PHASE B BACKEND QUOTA & CLEANUP CONTRACT:
--     1. Call reserve_mailbox_storage_quota(mailbox_id, estimated_bytes, message_id)
--        BEFORE writing new messages, attachments, or Storage objects.
--        If appending attachments to an existing draft/message, pass its message_id.
--     2. Upload objects to private bucket 'mailbox-attachments' via service_role,
--        insert/update mail_messages / mail_attachments / mail_mailbox_items, and
--        validate actual uploaded byte sizes <= reserved_bytes. On any error,
--        delete Storage objects and call release_mailbox_storage_reservation(id).
--     3. Call commit_mailbox_storage_reservation(reservation_id, actual_bytes, message_id)
--        AFTER DB writes succeed (or earlier with message_id/baseline tracking;
--        baseline_bytes ensures neither pre-commit nor post-commit double-counts
--        or undercounts bytes).
--     4. Draft / trashed-message purging MUST run in backend service_role handlers:
--        delete orphaned mail_messages (which cascades mail_attachments and
--        enqueues paths in mail_storage_cleanup_queue), then remove objects from
--        bucket 'mailbox-attachments' via Supabase Storage Admin API and mark
--        mail_storage_cleanup_queue rows as completed.
-- ----------------------------------------------------------------------------

-- L-3 & M-3: Separated message and attachment queries including drafts without items
CREATE OR REPLACE FUNCTION public.compute_mailbox_committed_bytes(
  p_mailbox_id uuid,
  OUT message_bytes bigint,
  OUT attachment_bytes bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  SELECT COALESCE(SUM(m.raw_size_bytes), 0)
  INTO message_bytes
  FROM (
    SELECT mi.message_id
    FROM public.mail_mailbox_items mi
    WHERE mi.mailbox_id = p_mailbox_id
    UNION
    SELECT m2.id AS message_id
    FROM public.mail_messages m2
    WHERE m2.sender_mailbox_id = p_mailbox_id
      AND m2.is_draft = true
  ) mm
  JOIN public.mail_messages m ON m.id = mm.message_id;

  SELECT COALESCE(SUM(a.size_bytes), 0)
  INTO attachment_bytes
  FROM (
    SELECT mi.message_id
    FROM public.mail_mailbox_items mi
    WHERE mi.mailbox_id = p_mailbox_id
    UNION
    SELECT m2.id AS message_id
    FROM public.mail_messages m2
    WHERE m2.sender_mailbox_id = p_mailbox_id
      AND m2.is_draft = true
  ) mm
  JOIN public.mail_attachments a ON a.message_id = mm.message_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.compute_mailbox_message_bytes(
  p_mailbox_id uuid,
  p_message_id uuid
)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_msg boolean := false;
  v_msg_bytes bigint := 0;
  v_att_bytes bigint := 0;
BEGIN
  IF p_mailbox_id IS NULL OR p_message_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.mail_mailbox_items mi
    WHERE mi.mailbox_id = p_mailbox_id
      AND mi.message_id = p_message_id
    UNION
    SELECT 1
    FROM public.mail_messages m
    WHERE m.id = p_message_id
      AND m.sender_mailbox_id = p_mailbox_id
      AND m.is_draft = true
  ) INTO v_has_msg;

  IF NOT v_has_msg THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(m.raw_size_bytes, 0) INTO v_msg_bytes
  FROM public.mail_messages m
  WHERE m.id = p_message_id;

  SELECT COALESCE(SUM(a.size_bytes), 0) INTO v_att_bytes
  FROM public.mail_attachments a
  WHERE a.message_id = p_message_id;

  RETURN v_msg_bytes + v_att_bytes;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_mailbox_storage_usage(
  p_mailbox_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mb public.internal_mailboxes%ROWTYPE;
  v_msg_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_reserved_bytes bigint := 0;
  v_used bigint := 0;
  v_pct numeric := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.is_admin_user() OR public.is_active_mailbox_owner(p_mailbox_id)) THEN
    RAISE EXCEPTION 'Not authorized to inspect mailbox storage usage'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_mb
  FROM public.internal_mailboxes
  WHERE id = p_mailbox_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mailbox % not found', p_mailbox_id
      USING ERRCODE = 'P0002';
  END IF;

  SELECT cb.message_bytes, cb.attachment_bytes
  INTO v_msg_bytes, v_att_bytes
  FROM public.compute_mailbox_committed_bytes(p_mailbox_id) cb;

  SELECT COALESCE(SUM(r.reserved_bytes), 0) INTO v_reserved_bytes
  FROM public.mail_storage_reservations r
  WHERE r.mailbox_id = p_mailbox_id
    AND r.status = 'reserved'
    AND r.expires_at > now();

  v_used := v_msg_bytes + v_att_bytes + v_reserved_bytes;
  IF v_mb.quota_bytes > 0 THEN
    v_pct := LEAST(100, ROUND((v_used::numeric / v_mb.quota_bytes::numeric) * 100, 2));
  END IF;

  RETURN jsonb_build_object(
    'mailbox_id', v_mb.id,
    'status', v_mb.status,
    'quota_bytes', v_mb.quota_bytes,
    'message_bytes', v_msg_bytes,
    'attachment_bytes', v_att_bytes,
    'reserved_bytes', v_reserved_bytes,
    'used_bytes', v_used,
    'available_bytes', GREATEST(0, v_mb.quota_bytes - v_used),
    'percent_used', v_pct
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_mail_server_storage_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active_count integer := 0;
  v_total_count integer := 0;
  v_allocated bigint := 0;
  v_msg_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_reserved_bytes bigint := 0;
  v_total_used bigint := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Administrator permissions required for mail server storage summary'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE status = 'active'),
    COUNT(*),
    COALESCE(SUM(quota_bytes) FILTER (WHERE status = 'active'), 0)
  INTO v_active_count, v_total_count, v_allocated
  FROM public.internal_mailboxes;

  -- L-3 & M-3: Separate message and attachment sums, including drafts without items
  SELECT COALESCE(SUM(m.raw_size_bytes), 0)
  INTO v_msg_bytes
  FROM (
    SELECT mi.mailbox_id, mi.message_id
    FROM public.mail_mailbox_items mi
    JOIN public.internal_mailboxes am ON am.id = mi.mailbox_id
    WHERE am.status = 'active'
    UNION
    SELECT m2.sender_mailbox_id AS mailbox_id, m2.id AS message_id
    FROM public.mail_messages m2
    JOIN public.internal_mailboxes am ON am.id = m2.sender_mailbox_id
    WHERE m2.is_draft = true
      AND am.status = 'active'
  ) mm
  JOIN public.mail_messages m ON m.id = mm.message_id;

  SELECT COALESCE(SUM(a.size_bytes), 0)
  INTO v_att_bytes
  FROM (
    SELECT mi.mailbox_id, mi.message_id
    FROM public.mail_mailbox_items mi
    JOIN public.internal_mailboxes am ON am.id = mi.mailbox_id
    WHERE am.status = 'active'
    UNION
    SELECT m2.sender_mailbox_id AS mailbox_id, m2.id AS message_id
    FROM public.mail_messages m2
    JOIN public.internal_mailboxes am ON am.id = m2.sender_mailbox_id
    WHERE m2.is_draft = true
      AND am.status = 'active'
  ) mm
  JOIN public.mail_attachments a ON a.message_id = mm.message_id;

  SELECT COALESCE(SUM(r.reserved_bytes), 0) INTO v_reserved_bytes
  FROM public.mail_storage_reservations r
  JOIN public.internal_mailboxes mb ON mb.id = r.mailbox_id
  WHERE mb.status = 'active'
    AND r.status = 'reserved'
    AND r.expires_at > now();

  v_total_used := v_msg_bytes + v_att_bytes + v_reserved_bytes;

  RETURN jsonb_build_object(
    'active_mailboxes', v_active_count,
    'total_mailboxes', v_total_count,
    'total_allocated_bytes', v_allocated,
    'total_used_bytes', v_total_used,
    'total_available_bytes', GREATEST(0, v_allocated - v_total_used)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_mailbox_storage_quota(
  p_mailbox_id uuid,
  p_bytes bigint,
  p_message_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mb public.internal_mailboxes%ROWTYPE;
  v_msg_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_reserved_bytes bigint := 0;
  v_baseline bigint := 0;
  v_used bigint := 0;
  v_required bigint := GREATEST(0, COALESCE(p_bytes, 0));
  v_res_id uuid;
BEGIN
  IF p_mailbox_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Mailbox ID is required');
  END IF;

  -- Serialize reservations per mailbox across concurrent requests
  PERFORM pg_advisory_xact_lock(hashtext('mailbox_quota_' || p_mailbox_id::text));

  UPDATE public.mail_storage_reservations
  SET status = 'released'
  WHERE mailbox_id = p_mailbox_id
    AND status = 'reserved'
    AND expires_at <= now();

  SELECT * INTO v_mb
  FROM public.internal_mailboxes
  WHERE id = p_mailbox_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'error', 'Mailbox not found');
  END IF;

  IF v_mb.status <> 'active' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'mailbox_id', v_mb.id,
      'status', v_mb.status,
      'error', 'Mailbox is not active'
    );
  END IF;

  SELECT cb.message_bytes, cb.attachment_bytes
  INTO v_msg_bytes, v_att_bytes
  FROM public.compute_mailbox_committed_bytes(p_mailbox_id) cb;

  SELECT COALESCE(SUM(reserved_bytes), 0) INTO v_reserved_bytes
  FROM public.mail_storage_reservations
  WHERE mailbox_id = p_mailbox_id
    AND status = 'reserved';

  v_used := v_msg_bytes + v_att_bytes + v_reserved_bytes;

  IF (v_used + v_required) > v_mb.quota_bytes THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reservation_id', NULL,
      'mailbox_id', v_mb.id,
      'used_bytes', v_used,
      'quota_bytes', v_mb.quota_bytes,
      'available_bytes', GREATEST(0, v_mb.quota_bytes - v_used),
      'requested_bytes', v_required
    );
  END IF;

  v_baseline := public.compute_mailbox_message_bytes(p_mailbox_id, p_message_id);

  INSERT INTO public.mail_storage_reservations (
    mailbox_id,
    message_id,
    baseline_bytes,
    reserved_bytes,
    status
  )
  VALUES (
    p_mailbox_id,
    p_message_id,
    v_baseline,
    v_required,
    'reserved'
  )
  RETURNING id INTO v_res_id;

  RETURN jsonb_build_object(
    'allowed', true,
    'reservation_id', v_res_id,
    'mailbox_id', v_mb.id,
    'baseline_bytes', v_baseline,
    'used_bytes', v_used + v_required,
    'quota_bytes', v_mb.quota_bytes,
    'available_bytes', GREATEST(0, v_mb.quota_bytes - (v_used + v_required)),
    'requested_bytes', v_required
  );
END;
$$;

DROP FUNCTION IF EXISTS public.commit_mailbox_storage_reservation(uuid, bigint);

CREATE OR REPLACE FUNCTION public.commit_mailbox_storage_reservation(
  p_reservation_id uuid,
  p_actual_bytes bigint,
  p_message_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res public.mail_storage_reservations%ROWTYPE;
  v_actual bigint := GREATEST(0, COALESCE(p_actual_bytes, 0));
  v_mb public.internal_mailboxes%ROWTYPE;
  v_msg_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_other_reserved bigint := 0;
  v_target_message_id uuid;
  v_current_for_msg bigint := 0;
  v_recorded_delta bigint := 0;
  v_unrecorded_actual bigint := 0;
  v_total_after_commit bigint := 0;
BEGIN
  SELECT * INTO v_res
  FROM public.mail_storage_reservations
  WHERE id = p_reservation_id;

  IF NOT FOUND OR v_res.status <> 'reserved' THEN
    RAISE EXCEPTION 'Mailbox storage reservation % cannot be committed (status: %)',
      p_reservation_id, COALESCE(v_res.status, 'missing')
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mailbox_quota_' || v_res.mailbox_id::text));

  SELECT * INTO v_res
  FROM public.mail_storage_reservations
  WHERE id = p_reservation_id
  FOR UPDATE;

  IF v_res.status <> 'reserved' THEN
    RAISE EXCEPTION 'Mailbox storage reservation % is no longer reserved', p_reservation_id
      USING ERRCODE = 'P0001';
  END IF;

  IF v_res.expires_at <= now() THEN
    UPDATE public.mail_storage_reservations
    SET status = 'released'
    WHERE id = p_reservation_id;

    RAISE EXCEPTION 'Mailbox storage reservation % has expired', p_reservation_id
      USING ERRCODE = 'P0001';
  END IF;

  IF v_res.message_id IS NOT NULL AND p_message_id IS NOT NULL AND p_message_id <> v_res.message_id THEN
    RAISE EXCEPTION 'Reservation message_id mismatch (% vs %)', v_res.message_id, p_message_id
      USING ERRCODE = '23514';
  END IF;

  v_target_message_id := COALESCE(v_res.message_id, p_message_id);

  IF v_actual > v_res.reserved_bytes THEN
    RAISE EXCEPTION 'Actual size (% bytes) exceeds reserved quota (% bytes)',
      v_actual, v_res.reserved_bytes
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_mb
  FROM public.internal_mailboxes
  WHERE id = v_res.mailbox_id;

  IF NOT FOUND OR v_mb.status <> 'active' THEN
    RAISE EXCEPTION 'Mailbox % is not active on commit', v_res.mailbox_id
      USING ERRCODE = '42501';
  END IF;

  SELECT cb.message_bytes, cb.attachment_bytes
  INTO v_msg_bytes, v_att_bytes
  FROM public.compute_mailbox_committed_bytes(v_res.mailbox_id) cb;

  SELECT COALESCE(SUM(reserved_bytes), 0) INTO v_other_reserved
  FROM public.mail_storage_reservations
  WHERE mailbox_id = v_res.mailbox_id
    AND status = 'reserved'
    AND id <> p_reservation_id
    AND expires_at > now();

  v_current_for_msg := public.compute_mailbox_message_bytes(v_res.mailbox_id, v_target_message_id);
  v_recorded_delta := GREATEST(0, v_current_for_msg - COALESCE(v_res.baseline_bytes, 0));
  v_unrecorded_actual := GREATEST(0, v_actual - v_recorded_delta);
  v_total_after_commit := v_msg_bytes + v_att_bytes + v_other_reserved + v_unrecorded_actual;

  IF v_total_after_commit > v_mb.quota_bytes THEN
    RAISE EXCEPTION 'Mailbox quota (% bytes) exceeded on commit (projected % bytes)',
      v_mb.quota_bytes, v_total_after_commit
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.mail_storage_reservations
  SET status = 'committed',
      actual_bytes = v_actual,
      message_id = COALESCE(message_id, v_target_message_id)
  WHERE id = p_reservation_id
    AND status = 'reserved';
END;
$$;

CREATE OR REPLACE FUNCTION public.release_mailbox_storage_reservation(
  p_reservation_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mailbox_id uuid;
BEGIN
  SELECT mailbox_id INTO v_mailbox_id
  FROM public.mail_storage_reservations
  WHERE id = p_reservation_id;

  IF v_mailbox_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mailbox_quota_' || v_mailbox_id::text));
  END IF;

  UPDATE public.mail_storage_reservations
  SET status = 'released'
  WHERE id = p_reservation_id
    AND status = 'reserved';
END;
$$;

-- M-1: Trusted server-side inspection of uploaded object metadata in private bucket
CREATE OR REPLACE FUNCTION public.get_mailbox_storage_object_info(
  p_object_name text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_size bigint := -1;
  v_mime text;
BEGIN
  IF p_object_name IS NULL
     OR position('..' in p_object_name) > 0
     OR p_object_name !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$' THEN
    RETURN jsonb_build_object('exists', false, 'error', 'Invalid storage object path');
  END IF;

  SELECT
    COALESCE(NULLIF(o.metadata->>'size', '')::bigint, -1),
    NULLIF(o.metadata->>'mimetype', '')
  INTO v_size, v_mime
  FROM storage.objects o
  WHERE o.bucket_id = 'mailbox-attachments'
    AND o.name = p_object_name
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('exists', false);
  END IF;

  RETURN jsonb_build_object(
    'exists', true,
    'size_bytes', v_size,
    'mime_type', COALESCE(v_mime, 'application/octet-stream')
  );
END;
$$;

-- M-3: Atomic shared rate-limit RPC safe across concurrent Vercel instances
CREATE OR REPLACE FUNCTION public.check_mail_rate_limit(
  p_bucket_key text,
  p_max_requests integer,
  p_window_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => GREATEST(1, COALESCE(p_window_seconds, 60)));
  v_max integer := GREATEST(1, COALESCE(p_max_requests, 60));
  v_row public.mail_rate_limit_hits%ROWTYPE;
  v_retry integer := 0;
BEGIN
  IF p_bucket_key IS NULL OR char_length(TRIM(p_bucket_key)) = 0 THEN
    RAISE EXCEPTION 'Rate limit bucket key is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.mail_rate_limit_hits AS h (
    bucket_key,
    window_started_at,
    request_count,
    updated_at
  )
  VALUES (
    TRIM(p_bucket_key),
    v_now,
    1,
    v_now
  )
  ON CONFLICT (bucket_key) DO UPDATE
    SET window_started_at = CASE
          WHEN (v_now - h.window_started_at) >= v_window THEN v_now
          ELSE h.window_started_at
        END,
        request_count = CASE
          WHEN (v_now - h.window_started_at) >= v_window THEN 1
          ELSE h.request_count + 1
        END,
        updated_at = v_now
  RETURNING * INTO v_row;

  IF v_row.request_count > v_max THEN
    v_retry := GREATEST(
      1,
      CEIL(EXTRACT(EPOCH FROM ((v_row.window_started_at + v_window) - v_now)))::integer
    );
    RETURN jsonb_build_object(
      'allowed', false,
      'count', v_row.request_count,
      'limit', v_max,
      'retry_after_seconds', v_retry
    );
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'count', v_row.request_count,
    'limit', v_max,
    'retry_after_seconds', 0
  );
END;
$$;

-- H-1: Atomic deletion of caller's mailbox item and safe conditional orphan purge
CREATE OR REPLACE FUNCTION public.purge_mailbox_item_and_orphan_message(
  p_mailbox_id uuid,
  p_target_id uuid,
  p_by_message_id boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.mail_mailbox_items%ROWTYPE;
  v_draft public.mail_messages%ROWTYPE;
  v_message_id uuid;
  v_remaining boolean := false;
  v_purged boolean := false;
  v_cleanup_paths text[] := '{}'::text[];
BEGIN
  IF p_mailbox_id IS NULL OR p_target_id IS NULL THEN
    RAISE EXCEPTION 'mailbox_id and target_id are required' USING ERRCODE = '22023';
  END IF;

  IF p_by_message_id THEN
    SELECT * INTO v_item
    FROM public.mail_mailbox_items
    WHERE mailbox_id = p_mailbox_id
      AND message_id = p_target_id
      AND recipient_role = 'draft'
    FOR UPDATE;
  ELSE
    SELECT * INTO v_item
    FROM public.mail_mailbox_items
    WHERE mailbox_id = p_mailbox_id
      AND id = p_target_id
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    IF p_by_message_id THEN
      SELECT * INTO v_draft
      FROM public.mail_messages
      WHERE id = p_target_id
        AND sender_mailbox_id = p_mailbox_id
        AND is_draft = true
      FOR UPDATE;

      IF FOUND THEN
        SELECT COALESCE(array_agg(a.storage_path), '{}'::text[]) INTO v_cleanup_paths
        FROM public.mail_attachments a
        WHERE a.message_id = v_draft.id;

        DELETE FROM public.mail_messages WHERE id = v_draft.id;

        RETURN jsonb_build_object(
          'deleted', true,
          'id', NULL,
          'message_id', v_draft.id,
          'purged_message', true,
          'cleanup_paths', v_cleanup_paths
        );
      END IF;
    END IF;

    RAISE EXCEPTION 'Mailbox item not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_item.folder NOT IN ('Drafts', 'Trash') THEN
    RAISE EXCEPTION 'Move the message to Trash before permanently deleting it'
      USING ERRCODE = '23514';
  END IF;

  IF p_by_message_id AND v_item.recipient_role <> 'draft' THEN
    RAISE EXCEPTION 'Only unsent drafts can be deleted via the draft endpoint'
      USING ERRCODE = '23514';
  END IF;

  v_message_id := v_item.message_id;

  -- Serialize concurrent deletions against the parent message row before checking remaining items
  PERFORM 1 FROM public.mail_messages WHERE id = v_message_id FOR UPDATE;

  DELETE FROM public.mail_mailbox_items
  WHERE id = v_item.id
    AND mailbox_id = p_mailbox_id;

  SELECT EXISTS (
    SELECT 1
    FROM public.mail_mailbox_items mi
    WHERE mi.message_id = v_message_id
  ) INTO v_remaining;

  IF NOT v_remaining THEN
    SELECT COALESCE(array_agg(a.storage_path), '{}'::text[]) INTO v_cleanup_paths
    FROM public.mail_attachments a
    WHERE a.message_id = v_message_id;

    DELETE FROM public.mail_messages WHERE id = v_message_id;
    v_purged := true;
  END IF;

  RETURN jsonb_build_object(
    'deleted', true,
    'id', v_item.id,
    'message_id', v_message_id,
    'purged_message', v_purged,
    'cleanup_paths', v_cleanup_paths
  );
END;
$$;

-- H-2 & M-4: Complete single-transaction internal mail send (draft conversion, idempotency, quotas, items, deliveries)
CREATE OR REPLACE FUNCTION public.send_internal_mail_atomic(
  p_sender_mailbox_id uuid,
  p_sender_user_id uuid,
  p_draft_message_id uuid DEFAULT NULL,
  p_parent_message_id uuid DEFAULT NULL,
  p_to_emails text[] DEFAULT '{}'::text[],
  p_cc_emails text[] DEFAULT '{}'::text[],
  p_bcc_emails text[] DEFAULT '{}'::text[],
  p_subject text DEFAULT '(No subject)',
  p_snippet text DEFAULT '',
  p_body_text text DEFAULT '',
  p_body_html text DEFAULT NULL,
  p_client_request_id text DEFAULT NULL,
  p_max_recipients integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_settings public.mail_server_settings%ROWTYPE;
  v_domain text := 'tejaskpai.com';
  v_sender_mb public.internal_mailboxes%ROWTYPE;
  v_draft public.mail_messages%ROWTYPE;
  v_parent public.mail_messages%ROWTYPE;
  v_thread_id uuid := gen_random_uuid();
  v_parent_id uuid := NULL;
  v_message_id uuid;
  v_existing_att_bytes bigint := 0;
  v_raw_size bigint := 0;
  v_total_payload bigint := 0;
  v_sender_delta bigint := 0;
  v_idem_key text := NULLIF(TRIM(COALESCE(p_client_request_id, '')), '');
  v_claimed_key text;
  v_subject text := COALESCE(NULLIF(TRIM(COALESCE(p_subject, '')), ''), '(No subject)');
  v_body_text text := COALESCE(p_body_text, '');
  v_body_html text := p_body_html;
  v_snippet text := COALESCE(p_snippet, '');
  v_to_clean text[] := '{}'::text[];
  v_cc_clean text[] := '{}'::text[];
  v_bcc_clean text[] := '{}'::text[];
  v_rec_emails text[] := '{}'::text[];
  v_rec_roles text[] := '{}'::text[];
  v_rec_mb_ids uuid[] := '{}'::uuid[];
  v_email text;
  v_role text;
  v_idx integer;
  v_target_mb public.internal_mailboxes%ROWTYPE;
  v_lock_mb_id uuid;
  v_lock_mb public.internal_mailboxes%ROWTYPE;
  v_msg_bytes bigint := 0;
  v_att_bytes bigint := 0;
  v_res_bytes bigint := 0;
  v_needed bigint := 0;
  v_message_row public.mail_messages%ROWTYPE;
  v_sent_item public.mail_mailbox_items%ROWTYPE;
  v_deliveries jsonb := '[]'::jsonb;
  v_del_row public.mail_deliveries%ROWTYPE;
  v_item_idem text;
  v_max_rec integer := GREATEST(1, COALESCE(p_max_recipients, 50));
BEGIN
  IF p_sender_mailbox_id IS NULL OR p_sender_user_id IS NULL THEN
    RAISE EXCEPTION 'Sender mailbox and user are required' USING ERRCODE = '22023';
  END IF;

  -- Atomic idempotency claim (prevents concurrent double-send before touching quotas or messages)
  IF v_idem_key IS NOT NULL THEN
    v_idem_key := 'req:' || p_sender_mailbox_id::text || ':' || v_idem_key;
    DELETE FROM public.mail_send_idempotency_keys
    WHERE idempotency_key = v_idem_key
      AND expires_at <= v_now;

    INSERT INTO public.mail_send_idempotency_keys (
      idempotency_key,
      sender_mailbox_id,
      status
    )
    VALUES (
      v_idem_key,
      p_sender_mailbox_id,
      'processing'
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING idempotency_key INTO v_claimed_key;

    IF v_claimed_key IS NULL THEN
      RAISE EXCEPTION 'Duplicate send prevented for this client_request_id'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  SELECT * INTO v_settings
  FROM public.mail_server_settings
  WHERE setting_key = 'default';

  v_domain := LOWER(TRIM(COALESCE(NULLIF(v_settings.default_domain, ''), 'tejaskpai.com')));

  SELECT * INTO v_sender_mb
  FROM public.internal_mailboxes
  WHERE id = p_sender_mailbox_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sender mailbox not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_sender_mb.user_id <> p_sender_user_id THEN
    RAISE EXCEPTION 'Caller does not own sender mailbox' USING ERRCODE = '42501';
  END IF;
  IF v_sender_mb.status <> 'active' THEN
    RAISE EXCEPTION 'Sender mailbox is % and cannot send mail', v_sender_mb.status
      USING ERRCODE = '42501';
  END IF;

  -- Lock & validate draft or reply parent context
  IF p_draft_message_id IS NOT NULL THEN
    SELECT * INTO v_draft
    FROM public.mail_messages
    WHERE id = p_draft_message_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Draft message not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_draft.sender_mailbox_id <> p_sender_mailbox_id OR v_draft.sender_user_id <> p_sender_user_id THEN
      RAISE EXCEPTION 'Not authorized to send this draft' USING ERRCODE = '42501';
    END IF;
    IF v_draft.is_draft IS NOT TRUE THEN
      RAISE EXCEPTION 'This draft has already been sent' USING ERRCODE = '23505';
    END IF;

    SELECT COALESCE(SUM(a.size_bytes), 0) INTO v_existing_att_bytes
    FROM public.mail_attachments a
    WHERE a.message_id = v_draft.id;

    v_message_id := v_draft.id;
    v_parent_id := v_draft.parent_message_id;
    v_thread_id := v_draft.thread_id;
  ELSE
    v_message_id := gen_random_uuid();
    IF p_parent_message_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.mail_mailbox_items mi
        WHERE mi.mailbox_id = p_sender_mailbox_id
          AND mi.message_id = p_parent_message_id
      ) THEN
        RAISE EXCEPTION 'Not authorized to reply to or forward this message'
          USING ERRCODE = '42501';
      END IF;

      SELECT * INTO v_parent
      FROM public.mail_messages
      WHERE id = p_parent_message_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Parent message not found' USING ERRCODE = 'P0002';
      END IF;

      v_parent_id := v_parent.id;
      v_thread_id := v_parent.thread_id;
    END IF;
  END IF;

  -- Normalize To / CC / BCC lists and deduplicate recipients (precedence: to > cc > bcc)
  FOREACH v_email IN ARRAY COALESCE(p_to_emails, '{}'::text[]) LOOP
    v_email := LOWER(TRIM(COALESCE(v_email, '')));
    IF v_email <> '' AND NOT (v_email = ANY(v_to_clean)) THEN
      v_to_clean := array_append(v_to_clean, v_email);
    END IF;
  END LOOP;

  FOREACH v_email IN ARRAY COALESCE(p_cc_emails, '{}'::text[]) LOOP
    v_email := LOWER(TRIM(COALESCE(v_email, '')));
    IF v_email <> '' AND NOT (v_email = ANY(v_cc_clean)) THEN
      v_cc_clean := array_append(v_cc_clean, v_email);
    END IF;
  END LOOP;

  FOREACH v_email IN ARRAY COALESCE(p_bcc_emails, '{}'::text[]) LOOP
    v_email := LOWER(TRIM(COALESCE(v_email, '')));
    IF v_email <> '' AND NOT (v_email = ANY(v_bcc_clean)) THEN
      v_bcc_clean := array_append(v_bcc_clean, v_email);
    END IF;
  END LOOP;

  FOR v_idx IN 1..3 LOOP
    FOR v_email IN
      SELECT unnest(CASE v_idx WHEN 1 THEN v_to_clean WHEN 2 THEN v_cc_clean ELSE v_bcc_clean END)
    LOOP
      v_role := CASE v_idx WHEN 1 THEN 'to' WHEN 2 THEN 'cc' ELSE 'bcc' END;
      IF NOT (v_email = ANY(v_rec_emails)) THEN
        IF v_settings.external_sending_enabled IS NOT TRUE AND right(v_email, char_length(v_domain) + 1) <> ('@' || v_domain) THEN
          RAISE EXCEPTION 'External sending is disabled (% must be @%)', v_email, v_domain
            USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_target_mb
        FROM public.internal_mailboxes
        WHERE LOWER(email_address) = v_email;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Unprovisioned internal recipient: %', v_email
            USING ERRCODE = 'P0002';
        END IF;

        IF v_target_mb.status <> 'active' THEN
          RAISE EXCEPTION 'Cannot deliver to % mailbox: %', v_target_mb.status, v_email
            USING ERRCODE = '42501';
        END IF;

        v_rec_emails := array_append(v_rec_emails, v_email);
        v_rec_roles := array_append(v_rec_roles, v_role);
        v_rec_mb_ids := array_append(v_rec_mb_ids, v_target_mb.id);
      END IF;
    END LOOP;
  END LOOP;

  IF COALESCE(array_length(v_rec_mb_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'At least one recipient (To, CC, or BCC) is required'
      USING ERRCODE = '22023';
  END IF;

  IF array_length(v_rec_mb_ids, 1) > v_max_rec THEN
    RAISE EXCEPTION 'Recipient count exceeds maximum allowed (% recipients)', v_max_rec
      USING ERRCODE = '22023';
  END IF;

  v_raw_size := GREATEST(0, octet_length(v_body_text) + octet_length(COALESCE(v_body_html, '')));
  v_total_payload := v_raw_size + v_existing_att_bytes;
  v_sender_delta := CASE
    WHEN p_draft_message_id IS NOT NULL THEN GREATEST(0, v_raw_size - COALESCE(v_draft.raw_size_bytes, 0))
    ELSE v_raw_size
  END;

  -- Lock & reserve quota across sender and all distinct non-self recipients in sorted mailbox UUID order
  FOR v_lock_mb_id IN
    SELECT DISTINCT mb_id
    FROM unnest(array_append(v_rec_mb_ids, p_sender_mailbox_id)) AS mb_id
    ORDER BY mb_id ASC
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('mailbox_quota_' || v_lock_mb_id::text));

    UPDATE public.mail_storage_reservations
    SET status = 'released'
    WHERE mailbox_id = v_lock_mb_id
      AND status = 'reserved'
      AND expires_at <= v_now;

    SELECT * INTO v_lock_mb
    FROM public.internal_mailboxes
    WHERE id = v_lock_mb_id
    FOR UPDATE;

    IF NOT FOUND OR v_lock_mb.status <> 'active' THEN
      RAISE EXCEPTION 'Mailbox % is not active', v_lock_mb_id USING ERRCODE = '42501';
    END IF;

    v_needed := CASE
      WHEN v_lock_mb_id = p_sender_mailbox_id THEN v_sender_delta
      ELSE v_total_payload
    END;

    IF v_needed > 0 THEN
      SELECT cb.message_bytes, cb.attachment_bytes
      INTO v_msg_bytes, v_att_bytes
      FROM public.compute_mailbox_committed_bytes(v_lock_mb_id) cb;

      SELECT COALESCE(SUM(reserved_bytes), 0) INTO v_res_bytes
      FROM public.mail_storage_reservations
      WHERE mailbox_id = v_lock_mb_id
        AND status = 'reserved';

      IF (v_msg_bytes + v_att_bytes + v_res_bytes + v_needed) > v_lock_mb.quota_bytes THEN
        RAISE EXCEPTION 'Mailbox storage quota exceeded for %', v_lock_mb.email_address
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END LOOP;

  -- Write canonical sent message + BCC + sender/recipient items + delivery records
  IF p_draft_message_id IS NOT NULL THEN
    UPDATE public.mail_messages
    SET from_name = v_sender_mb.display_name,
        from_email = v_sender_mb.email_address,
        to_emails = v_to_clean,
        cc_emails = v_cc_clean,
        subject = v_subject,
        snippet = v_snippet,
        body_text = v_body_text,
        body_html = v_body_html,
        raw_size_bytes = v_raw_size,
        status = 'sent',
        is_draft = false,
        sent_at = v_now
    WHERE id = v_draft.id
      AND is_draft = true
    RETURNING * INTO v_message_row;

    DELETE FROM public.mail_mailbox_items
    WHERE mailbox_id = p_sender_mailbox_id
      AND message_id = v_message_row.id
      AND recipient_role = 'draft';
  ELSE
    INSERT INTO public.mail_messages (
      id,
      thread_id,
      parent_message_id,
      sender_mailbox_id,
      sender_user_id,
      from_name,
      from_email,
      to_emails,
      cc_emails,
      subject,
      snippet,
      body_text,
      body_html,
      raw_size_bytes,
      source_channel,
      status,
      is_draft,
      sent_at
    )
    VALUES (
      v_message_id,
      v_thread_id,
      v_parent_id,
      p_sender_mailbox_id,
      p_sender_user_id,
      v_sender_mb.display_name,
      v_sender_mb.email_address,
      v_to_clean,
      v_cc_clean,
      v_subject,
      v_snippet,
      v_body_text,
      v_body_html,
      v_raw_size,
      'internal',
      'sent',
      false,
      v_now
    )
    RETURNING * INTO v_message_row;
  END IF;

  IF array_length(v_bcc_clean, 1) > 0 OR p_draft_message_id IS NOT NULL THEN
    INSERT INTO public.mail_message_bcc (message_id, bcc_emails)
    VALUES (v_message_row.id, v_bcc_clean)
    ON CONFLICT (message_id) DO UPDATE
      SET bcc_emails = EXCLUDED.bcc_emails;
  END IF;

  INSERT INTO public.mail_mailbox_items (
    mailbox_id,
    message_id,
    folder,
    recipient_role,
    is_unread
  )
  VALUES (
    p_sender_mailbox_id,
    v_message_row.id,
    'Sent',
    'sender',
    false
  )
  RETURNING * INTO v_sent_item;

  FOR v_idx IN 1..array_length(v_rec_mb_ids, 1) LOOP
    INSERT INTO public.mail_mailbox_items (
      mailbox_id,
      message_id,
      folder,
      recipient_role,
      is_unread
    )
    VALUES (
      v_rec_mb_ids[v_idx],
      v_message_row.id,
      'Inbox',
      v_rec_roles[v_idx],
      true
    );

    v_item_idem := 'internal:' || v_message_row.id::text || ':' || v_rec_mb_ids[v_idx]::text;

    INSERT INTO public.mail_deliveries (
      message_id,
      recipient_mailbox_id,
      recipient_email,
      delivery_scope,
      delivery_channel,
      idempotency_key,
      status,
      attempts,
      delivered_at
    )
    VALUES (
      v_message_row.id,
      v_rec_mb_ids[v_idx],
      v_rec_emails[v_idx],
      'internal',
      'internal_portal',
      v_item_idem,
      'sent',
      1,
      v_now
    )
    RETURNING * INTO v_del_row;

    v_deliveries := v_deliveries || jsonb_build_array(
      jsonb_build_object(
        'id', v_del_row.id,
        'recipient_email', v_del_row.recipient_email,
        'delivery_scope', v_del_row.delivery_scope,
        'delivery_channel', v_del_row.delivery_channel,
        'status', v_del_row.status,
        'delivered_at', v_del_row.delivered_at
      )
    );
  END LOOP;

  IF v_idem_key IS NOT NULL THEN
    UPDATE public.mail_send_idempotency_keys
    SET message_id = v_message_row.id,
        status = 'completed'
    WHERE idempotency_key = v_idem_key;
  END IF;

  RETURN jsonb_build_object(
    'message', to_jsonb(v_message_row),
    'sent_item', to_jsonb(v_sent_item),
    'deliveries', v_deliveries
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 12. Row Level Security & Least-Privilege Grants
-- ----------------------------------------------------------------------------
ALTER TABLE public.internal_mailboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_server_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_message_bcc ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_mailbox_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_storage_cleanup_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbound_mail_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_storage_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_send_idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_rate_limit_hits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.internal_mailboxes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_server_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_messages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_message_bcc FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_mailbox_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_attachments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_storage_cleanup_queue FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_deliveries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.inbound_mail_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_storage_reservations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_send_idempotency_keys FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mail_rate_limit_hits FROM PUBLIC, anon, authenticated;

-- internal_mailboxes: Admins provision/update/delete; users read only their own row
GRANT SELECT, INSERT, UPDATE, DELETE ON public.internal_mailboxes TO authenticated;
GRANT ALL PRIVILEGES ON public.internal_mailboxes TO service_role;

-- mail_server_settings: Active company users read non-secret config; admins modify
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mail_server_settings TO authenticated;
GRANT ALL PRIVILEGES ON public.mail_server_settings TO service_role;

-- mail_messages: H-2 & M-1: Full SELECT on all columns (BCC moved to mail_message_bcc);
-- mutations strictly via trusted backend service_role quota-enforced handlers.
GRANT SELECT ON public.mail_messages TO authenticated;
GRANT ALL PRIVILEGES ON public.mail_messages TO service_role;

-- mail_message_bcc: M-1: Sender & admin SELECT only; mutations via backend service_role.
GRANT SELECT ON public.mail_message_bcc TO authenticated;
GRANT ALL PRIVILEGES ON public.mail_message_bcc TO service_role;

-- mail_mailbox_items: H-2: Authorized SELECT + non-identity state UPDATE (read/star/archive/trash);
-- INSERT/DELETE strictly via backend service_role so quota & Storage cleanup remain consistent.
GRANT SELECT ON public.mail_mailbox_items TO authenticated;
GRANT UPDATE (folder, is_unread, is_starred, is_archived, deleted_at) ON public.mail_mailbox_items TO authenticated;
GRANT ALL PRIVILEGES ON public.mail_mailbox_items TO service_role;

-- mail_attachments: H-2: Authorized SELECT only; INSERT/UPDATE/DELETE strictly via backend service_role.
GRANT SELECT ON public.mail_attachments TO authenticated;
GRANT ALL PRIVILEGES ON public.mail_attachments TO service_role;

-- mail_storage_cleanup_queue: service_role only
GRANT ALL PRIVILEGES ON public.mail_storage_cleanup_queue TO service_role;

-- mail_deliveries: Senders & admins SELECT; mutations via backend service_role.
GRANT SELECT ON public.mail_deliveries TO authenticated;
GRANT ALL PRIVILEGES ON public.mail_deliveries TO service_role;

-- inbound_mail_events, reservations, idempotency keys & rate limits: service_role only (admins may SELECT inbound events)
GRANT SELECT ON public.inbound_mail_events TO authenticated;
GRANT ALL PRIVILEGES ON public.inbound_mail_events TO service_role;
GRANT ALL PRIVILEGES ON public.mail_storage_reservations TO service_role;
GRANT ALL PRIVILEGES ON public.mail_send_idempotency_keys TO service_role;
GRANT ALL PRIVILEGES ON public.mail_rate_limit_hits TO service_role;

-- 12a. internal_mailboxes policies (L-1: No cross-employee mailbox metadata exposure)
DROP POLICY IF EXISTS "Mail users can view own or active directory mailboxes" ON public.internal_mailboxes;
DROP POLICY IF EXISTS "Mail users can view own mailbox and admins view all" ON public.internal_mailboxes;
CREATE POLICY "Mail users can view own mailbox and admins view all"
  ON public.internal_mailboxes FOR SELECT
  TO authenticated
  USING (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Only admins can provision mailboxes" ON public.internal_mailboxes;
CREATE POLICY "Only admins can provision mailboxes"
  ON public.internal_mailboxes FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS "Only admins can update mailboxes" ON public.internal_mailboxes;
CREATE POLICY "Only admins can update mailboxes"
  ON public.internal_mailboxes FOR UPDATE
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS "Only admins can delete mailboxes" ON public.internal_mailboxes;
CREATE POLICY "Only admins can delete mailboxes"
  ON public.internal_mailboxes FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 12b. mail_server_settings policies
DROP POLICY IF EXISTS "Active company users can view mail server settings" ON public.mail_server_settings;
CREATE POLICY "Active company users can view mail server settings"
  ON public.mail_server_settings FOR SELECT
  TO authenticated
  USING (public.is_active_company_user());

DROP POLICY IF EXISTS "Only admins can modify mail server settings" ON public.mail_server_settings;
DROP POLICY IF EXISTS "Only admins can insert mail server settings" ON public.mail_server_settings;
CREATE POLICY "Only admins can insert mail server settings"
  ON public.mail_server_settings FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS "Only admins can update mail server settings" ON public.mail_server_settings;
CREATE POLICY "Only admins can update mail server settings"
  ON public.mail_server_settings FOR UPDATE
  TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS "Only admins can delete mail server settings" ON public.mail_server_settings;
CREATE POLICY "Only admins can delete mail server settings"
  ON public.mail_server_settings FOR DELETE
  TO authenticated
  USING (public.is_admin_user());

-- 12c. mail_messages policies (SELECT only for authenticated; writes via service_role)
DROP POLICY IF EXISTS "Active mailbox users can create mail drafts" ON public.mail_messages;
DROP POLICY IF EXISTS "Active mailbox users can edit own drafts" ON public.mail_messages;
DROP POLICY IF EXISTS "Active mailbox users can delete own drafts" ON public.mail_messages;
DROP POLICY IF EXISTS "Authorized mailbox users can read mail messages" ON public.mail_messages;
CREATE POLICY "Authorized mailbox users can read mail messages"
  ON public.mail_messages FOR SELECT
  TO authenticated
  USING (public.can_access_mail_message(id));

-- 12d. mail_message_bcc policies (M-1: Strictly sender & admin SELECT only)
DROP POLICY IF EXISTS "Only senders and admins can view mail message BCC" ON public.mail_message_bcc;
CREATE POLICY "Only senders and admins can view mail message BCC"
  ON public.mail_message_bcc FOR SELECT
  TO authenticated
  USING (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND EXISTS (
        SELECT 1
        FROM public.mail_messages m
        JOIN public.internal_mailboxes mb ON mb.id = m.sender_mailbox_id
        WHERE m.id = message_id
          AND m.sender_user_id = auth.uid()
          AND mb.user_id = auth.uid()
          AND mb.status = 'active'
      )
    )
  );

-- 12e. mail_mailbox_items policies (SELECT & safe non-identity UPDATE; INSERT/DELETE via service_role)
DROP POLICY IF EXISTS "Active mailbox users can create own draft items" ON public.mail_mailbox_items;
DROP POLICY IF EXISTS "Active mailbox users can delete own draft or trashed items" ON public.mail_mailbox_items;

DROP POLICY IF EXISTS "Mailbox owners and admins can view mailbox items" ON public.mail_mailbox_items;
CREATE POLICY "Mailbox owners and admins can view mailbox items"
  ON public.mail_mailbox_items FOR SELECT
  TO authenticated
  USING (
    public.is_admin_user()
    OR public.is_active_mailbox_owner(mailbox_id)
  );

DROP POLICY IF EXISTS "Active mailbox users can update own mailbox item state" ON public.mail_mailbox_items;
CREATE POLICY "Active mailbox users can update own mailbox item state"
  ON public.mail_mailbox_items FOR UPDATE
  TO authenticated
  USING (
    public.is_admin_user()
    OR public.is_active_mailbox_owner(mailbox_id)
  )
  WITH CHECK (
    public.is_admin_user()
    OR (
      public.is_active_mailbox_owner(mailbox_id)
      AND public.mail_item_identity_unchanged(id, mailbox_id, message_id, recipient_role)
    )
  );

-- 12f. mail_attachments policies (SELECT only for authenticated; writes via service_role)
DROP POLICY IF EXISTS "Active mailbox users can upload draft attachments" ON public.mail_attachments;
DROP POLICY IF EXISTS "Active mailbox users can delete own draft attachments" ON public.mail_attachments;
DROP POLICY IF EXISTS "Authorized mail users can view mail attachments" ON public.mail_attachments;
CREATE POLICY "Authorized mail users can view mail attachments"
  ON public.mail_attachments FOR SELECT
  TO authenticated
  USING (public.can_access_mail_message(message_id));

-- 12g. mail_deliveries & inbound_mail_events policies
DROP POLICY IF EXISTS "Senders and admins can view mail delivery statuses" ON public.mail_deliveries;
CREATE POLICY "Senders and admins can view mail delivery statuses"
  ON public.mail_deliveries FOR SELECT
  TO authenticated
  USING (
    public.is_admin_user()
    OR (
      public.is_active_company_user()
      AND EXISTS (
        SELECT 1
        FROM public.mail_messages m
        JOIN public.internal_mailboxes mb ON mb.id = m.sender_mailbox_id
        WHERE m.id = message_id
          AND m.sender_user_id = auth.uid()
          AND mb.user_id = auth.uid()
          AND mb.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS "Only admins can view inbound mail events" ON public.inbound_mail_events;
CREATE POLICY "Only admins can view inbound mail events"
  ON public.inbound_mail_events FOR SELECT
  TO authenticated
  USING (public.is_admin_user());

-- ----------------------------------------------------------------------------
-- 13. Private Storage Bucket & Policies: mailbox-attachments
--     H-2: Authenticated clients only get authorized SELECT (downloads/signed URLs);
--     all INSERT / UPDATE / DELETE object operations run strictly via backend
--     service_role so 5 GB quota & cleanup guarantees cannot be bypassed.
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES (
  'mailbox-attachments',
  'mailbox-attachments',
  false,
  26214400 -- 25 MB max per attachment
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 26214400;

DROP POLICY IF EXISTS "Authorized mail users can upload mailbox attachments" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete mailbox attachments from storage" ON storage.objects;
DROP POLICY IF EXISTS "Authorized mail users can read mailbox attachments" ON storage.objects;
CREATE POLICY "Authorized mail users can read mailbox attachments"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'mailbox-attachments'
    AND public.can_access_mailbox_storage_object(name)
  );

-- ----------------------------------------------------------------------------
-- 14. Function Execute Privilege Hardening
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.normalize_internal_mailbox_fields() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_mail_message_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_mail_mailbox_item_delivery() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_mail_attachment_cleanup() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_mail_delivery_record() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.compute_mailbox_committed_bytes(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_mailbox_committed_bytes(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.compute_mailbox_message_bytes(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_mailbox_message_bytes(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.is_active_mailbox_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_mailbox_owner(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_mail_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_mail_message(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.mail_item_identity_unchanged(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mail_item_identity_unchanged(uuid, uuid, uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_mailbox_storage_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_mailbox_storage_object(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_mail_message_bcc(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mail_message_bcc(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.list_active_mailbox_directory() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_active_mailbox_directory() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_mailbox_storage_usage(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mailbox_storage_usage(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_mail_server_storage_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mail_server_storage_summary() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reserve_mailbox_storage_quota(uuid, bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_mailbox_storage_quota(uuid, bigint, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.commit_mailbox_storage_reservation(uuid, bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_mailbox_storage_reservation(uuid, bigint, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.release_mailbox_storage_reservation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_mailbox_storage_reservation(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_mailbox_storage_object_info(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_mailbox_storage_object_info(text) TO service_role;

REVOKE ALL ON FUNCTION public.check_mail_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_mail_rate_limit(text, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.purge_mailbox_item_and_orphan_message(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_mailbox_item_and_orphan_message(uuid, uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.send_internal_mail_atomic(uuid, uuid, uuid, uuid, text[], text[], text[], text, text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_internal_mail_atomic(uuid, uuid, uuid, uuid, text[], text[], text[], text, text, text, text, text, integer) TO service_role;
