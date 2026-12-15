# Northstar — Company Inbox & CRM Portal (Phase 2)

Phase 2 transforms the Phase 1 Northstar frontend into a full-stack **Company Inbox & CRM Portal** backed by **Node.js + Express.js**, **Supabase PostgreSQL**, **Supabase Auth**, and **Supabase Storage**, while keeping the architecture ready for **Phase 3 Gmail API integration**.

## Supabase Setup Requirements

1. **Create a Supabase project** at https://supabase.com.
2. **Run the database migrations** in the Supabase SQL Editor (in order):
   - `supabase/migrations/001_phase2_schema.sql` — creates all 14 core PostgreSQL tables, FKs, indexes, and triggers.
   - `supabase/migrations/002_rls_and_storage.sql` — enables RLS on all 14 tables and creates the private `project-documents` Storage bucket.
   - `supabase/migrations/003_project_document_isolation.sql` — restricts employee project document access to assigned/created/client-owned projects.
   - `supabase/migrations/004_phase3_gmail_prep.sql` — adds Phase 3 Gmail columns, `gmail_connections`, atomic 5 GB quota reservation (`email_storage_reservations` + RPCs), and private `email-archives` bucket.
   - `supabase/migrations/005_email_security_and_quota_hardening.sql` — isolates emails, conversations, and `email-archives` attachments per employee/admin, restricts `is_active_company_user()` to internal roles (`admin`, `employee`), and defaults new public signups to `is_active = false` (pending administrator approval).
3. **(Optional) Seed clearly-labeled demo data**:
   - `supabase/seed_demo.sql` — inserts sample Canadian clients, leads, projects, communication logs, and follow-ups for Jan–Jun 2026, all flagged `is_demo = true` (shown with a `DEMO` badge in the UI). No fake Gmail messages are seeded.
4. **Configure environment variables**:
   - Copy `.env.example` to `.env` and fill in your Supabase Project URL, Anon Key, and Service Role Key.
   - Never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend code (`VITE_*` variables only use the public anon key).
5. **Verify Supabase connection**:
   ```powershell
   npm.cmd run check:supabase
   ```

## Run Locally

1. Install dependencies:
   ```powershell
   npm.cmd install
   ```
2. Start both the Express API (`http://localhost:4000`) and Vite frontend (`http://localhost:5173`):
   ```powershell
   npm.cmd run dev
   ```
3. **Activating & Assigning Accounts Safely**:
   - Unknown public signups via the login screen default to `role = 'employee'` and `is_active = false` (inactive until approved).
   - For your initial Administrator account, register via the signup form or Supabase Auth, then activate and promote it once in **Supabase SQL Editor**:
     ```sql
     UPDATE public.users
     SET role = 'admin', is_active = true, job_title = 'Administrator'
     WHERE email = 'your-admin-email@company.com';
     ```
   - Afterwards, administrators can provision active employees directly under **Settings → Team & roles** (`POST /api/users`) or activate/assign roles for pending signups (`PUT /api/users/:id`).
   - *(Future Client Portal recommendation)*: Keep external client accounts mapped via a dedicated `client_users(user_id, client_id)` table and `role = 'client'`, separate from internal `admin`/`employee` CRM policies.

## Email Archive 5 GB Quota
- Configured via `GMAIL_STORAGE_QUOTA_BYTES` (default `5368709120` bytes = **5 GB**).
- Tracks `emails.raw_size_bytes` + `email_attachments.size_bytes` + in-flight PostgreSQL `email_storage_reservations`.
- Project documents (`project_documents` / `project-documents` bucket) are excluded unless `GMAIL_INCLUDE_PROJECT_DOCS_IN_QUOTA=true`.

## Gmail OAuth Security & Operational Notes

1. **AES-256-GCM Token Encryption (`GMAIL_TOKEN_ENCRYPTION_KEY`):**
   - Set a dedicated `32+` character server-side secret for `GMAIL_TOKEN_ENCRYPTION_KEY` (never prefix with `VITE_`).
   - If `GMAIL_TOKEN_ENCRYPTION_KEY` is omitted, encryption falls back to `SUPABASE_SERVICE_ROLE_KEY`. Do **not** change an active encryption key without first disconnecting Gmail (or running a server-side token re-encryption migration), or stored encrypted tokens cannot be decrypted.
2. **External Testing Mode 7-Day Refresh Token Expiry:**
   - While the Google Cloud OAuth consent screen remains in **External / Testing** status (with test users), Google expires OAuth refresh tokens after **7 days**. Users will need to re-authorize **Connect Company Gmail** weekly until the Google app is either **Published** (with verification) or moved to a Google Workspace **Internal** app.
3. **Resumable Bounded Imports on Vercel:**
   - Historical imports (`Jan 1 – Jun 30, 2026`) run in bounded batches (saving `next_page_token` after every page) to fit within serverless execution limits while preserving duplicate prevention and atomic 5 GB quota enforcement. Click **Continue** in sync history to fetch remaining pages, or **Retry** if a run failed.

## Verification & Testing

- Run the automated API & RBAC test suite:
  ```powershell
  npm.cmd test
  ```
- Build the production frontend bundle:
  ```powershell
  npm.cmd run build
  ```
