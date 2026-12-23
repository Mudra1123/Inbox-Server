import fs from 'node:fs'
import path from 'node:path'
import request from 'supertest'
import { describe, expect, it, beforeEach } from 'vitest'
import { createApp } from '../server/app.js'
import { resetInMemoryAuthRateLimits } from '../server/services/provisioningService.js'

const MIGRATION_014_PATH = path.resolve('supabase/migrations/014_provisioning_unified_clients_and_rls.sql')
const ROLLBACK_014_PATH = path.resolve('supabase/migrations/014_rollback_provisioning_and_rls.sql')

function stripSqlCommentsAndLiterals(sql) {
  return sql
    .replace(/--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '$$$$')
    .replace(/'(?:''|[^'])*'/g, "''")
}

describe('Migration 014 & Rollback: Schema, Least-Privilege RLS & RPC Contract Verification', () => {
  beforeEach(() => {
    resetInMemoryAuthRateLimits()
  })

  it('defines balanced SQL transactions and exact Migration 014 schema, tables, indexes, and RPC contracts', () => {
    expect(fs.existsSync(MIGRATION_014_PATH)).toBe(true)
    expect(fs.existsSync(ROLLBACK_014_PATH)).toBe(true)

    const sql = fs.readFileSync(MIGRATION_014_PATH, 'utf8')
    const rollbackSql = fs.readFileSync(ROLLBACK_014_PATH, 'utf8')

    // Atomic BEGIN/COMMIT wrappers and balanced $$ dollar-quote blocks
    expect(sql).toMatch(/^\s*BEGIN;/m)
    expect(sql).toMatch(/^\s*COMMIT;\s*$/m)
    expect(rollbackSql).toMatch(/^\s*BEGIN;/m)
    expect(rollbackSql).toMatch(/^\s*COMMIT;\s*$/m)
    expect((sql.match(/\$\$/g) || []).length % 2).toBe(0)
    expect((rollbackSql.match(/\$\$/g) || []).length % 2).toBe(0)

    const stripped014 = stripSqlCommentsAndLiterals(sql)
    expect((stripped014.match(/\(/g) || []).length).toBe((stripped014.match(/\)/g) || []).length)
    const strippedRb = stripSqlCommentsAndLiterals(rollbackSql)
    expect((strippedRb.match(/\(/g) || []).length).toBe((strippedRb.match(/\)/g) || []).length)

    // 1. public.users provisioning extensions
    for (const col of [
      'portal_id',
      'personal_email',
      'must_change_password',
      'temp_password_expires_at',
      'password_changed_at',
      'last_login_at',
      'provisioned_by',
    ]) {
      expect(sql).toContain(col)
    }
    expect(sql).toContain('idx_users_portal_id_lower_uniq')

    // 2. employee_credential_deliveries locked to service_role
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.employee_credential_deliveries')
    expect(sql).toContain('REVOKE ALL ON public.employee_credential_deliveries FROM PUBLIC, anon, authenticated;')
    expect(sql).toContain('GRANT ALL PRIVILEGES ON public.employee_credential_deliveries TO service_role;')

    // 3. Dedicated auth rate limiting (separate from 011 mail_rate_limit_hits)
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.auth_rate_limit_hits')
    expect(stripped014).not.toContain('mail_rate_limit_hits')
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.check_auth_rate_limit(')
    expect(sql).toContain('p_ip_bucket_key')
    expect(sql).toContain('p_id_bucket_key')
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.record_auth_failure(')
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.clear_auth_failures(')
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.check_auth_rate_limit(text, text, integer, integer) FROM PUBLIC, anon, authenticated;')
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.record_auth_failure(text, integer, integer, integer) FROM PUBLIC, anon, authenticated;')
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.clear_auth_failures(text) FROM PUBLIC, anon, authenticated;')

    // 4. Unified clients & non-destructive lead migration map
    for (const col of ['lead_source', 'estimated_value', 'follow_up_date', 'legacy_lead_id', 'legacy_lead_code']) {
      expect(sql).toContain(col)
    }
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS item_type text')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.lead_to_client_migration_map')
    expect(stripped014).not.toMatch(/DROP\s+TABLE\s+.*\bleads\b/i)
    expect(stripped014).not.toMatch(/DELETE\s+FROM\s+public\.leads/i)
    expect(stripped014).not.toMatch(/internal_mailboxes|mail_messages|mailbox-attachments/i)
  })

  it('enforces least-privilege RLS, PII column scoping, post-reassignment isolation, and non-destructive rollback', () => {
    const sql = fs.readFileSync(MIGRATION_014_PATH, 'utf8')
    const rollbackSql = fs.readFileSync(ROLLBACK_014_PATH, 'utf8')

    // Column-scoped public.users SELECT excludes sensitive provisioning columns
    const usersGrantMatch = sql.match(/GRANT SELECT \(\s*([\s\S]*?)\s*\) ON public\.users TO authenticated;/i)
    expect(usersGrantMatch).toBeTruthy()
    expect(usersGrantMatch[1]).not.toContain('personal_email')
    expect(usersGrantMatch[1]).not.toContain('portal_id')
    expect(usersGrantMatch[1]).not.toContain('must_change_password')
    expect(usersGrantMatch[1]).not.toContain('temp_password_expires_at')
    expect(usersGrantMatch[1]).not.toContain('last_login_at')

    // First-login password change gate enforced at DB helper layer
    expect(sql).toContain('COALESCE(u.must_change_password, false) = false')

    // Post-reassignment isolation: no p.created_by / l.created_by bypass, no OR assigned_employee_id leak on follow_ups
    expect(sql).not.toContain('p.created_by = auth.uid()')
    expect(sql).not.toContain('l.created_by = auth.uid()')
    expect(sql).toContain('public.communication_log_protected_fields_unchanged')
    expect(sql).toContain('public.follow_up_protected_fields_unchanged')
    expect(sql).toContain('CREATE POLICY "Admins can delete project documents from storage"')
    expect(sql).toContain('CREATE POLICY "Only admins can update conversations"')
    expect(sql).toContain('CREATE POLICY "Only admins can update emails"')
    expect(sql).toContain('CREATE POLICY "Only admins can view activity logs"')
    expect(sql).toContain('CREATE POLICY "Only admins can view email sync history"')
    expect(sql).toContain('CREATE POLICY "Only admins can view safe gmail connection status"')

    // Rollback preserves business/audit records and checks constraints before reverting
    expect(rollbackSql).toContain('DROP TABLE IF EXISTS public.auth_rate_limit_hits;')
    expect(rollbackSql).not.toMatch(/DROP TABLE IF EXISTS public\.(users|clients|leads|projects|follow_ups|communication_logs|employee_credential_deliveries|lead_to_client_migration_map|internal_mailboxes|emails)/i)
    expect(rollbackSql).not.toMatch(/DELETE FROM public\.(users|clients|leads|projects|follow_ups|communication_logs|internal_mailboxes|emails)/i)
    expect(rollbackSql).toContain('Restore Pre-014 (Migration 009 + 012) Table Grants & RLS Policies')
    expect(rollbackSql).toContain('CREATE POLICY "Authorized company users can view clients"')
  })

  it('integrates cleanly with Migration 014 check_auth_rate_limit, record_auth_failure, and clear_auth_failures RPCs', async () => {
    const rateBuckets = new Map()
    const userRow = {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'empa@tejaskpai.com',
      portal_id: 'emp.alpha',
      full_name: 'Employee Alpha',
      role: 'employee',
      is_active: true,
      must_change_password: false,
      last_login_at: null,
    }

    const rpcDb = {
      from: (table) => {
        let eqCol = null
        let eqVal = null
        let op = 'select'
        let patch = null
        return {
          select() { return this },
          insert(d) { op = 'insert'; patch = d; return this },
          update(d) { op = 'update'; patch = d; return this },
          eq(c, v) { eqCol = c; eqVal = v; return this },
          maybeSingle() {
            if (table === 'users' && eqCol && userRow[eqCol] === eqVal) {
              return Promise.resolve({ data: userRow, error: null })
            }
            return Promise.resolve({ data: null, error: null })
          },
          then(resolve) {
            if (table === 'users' && op === 'update' && eqCol === 'id' && eqVal === userRow.id) {
              Object.assign(userRow, patch)
            }
            return Promise.resolve({ data: [], error: null }).then(resolve)
          },
        }
      },
      rpc: async (fn, params = {}) => {
        const now = Date.now()
        if (fn === 'check_auth_rate_limit') {
          const idRow = rateBuckets.get(params.p_id_bucket_key)
          if (idRow?.lockedUntil && idRow.lockedUntil > now) {
            return { data: { allowed: false, retry_after_seconds: 900 }, error: null }
          }
          const ipRow = rateBuckets.get(params.p_ip_bucket_key) || { count: 0 }
          ipRow.count += 1
          rateBuckets.set(params.p_ip_bucket_key, ipRow)
          if (ipRow.count > params.p_max_ip_requests) {
            return { data: { allowed: false, retry_after_seconds: 900 }, error: null }
          }
          return { data: { allowed: true, retry_after_seconds: 0 }, error: null }
        }
        if (fn === 'record_auth_failure') {
          const row = rateBuckets.get(params.p_bucket_key) || { failures: 0, lockedUntil: null }
          row.failures += 1
          if (row.failures >= params.p_max_failures) {
            row.lockedUntil = now + params.p_lockout_seconds * 1000
          }
          rateBuckets.set(params.p_bucket_key, row)
          return { data: { failure_count: row.failures, locked_until: row.lockedUntil }, error: null }
        }
        if (fn === 'clear_auth_failures') {
          rateBuckets.delete(params.p_bucket_key)
          return { data: null, error: null }
        }
        return { data: null, error: null }
      },
    }

    const app = createApp({
      getDb: () => rpcDb,
      getSystemDb: () => rpcDb,
      getPublicAuth: () => ({
        signInWithPassword: async ({ password }) =>
          password === 'CorrectPass123!'
            ? { data: { session: { access_token: 'tok-empA', refresh_token: 'ref-empA' } }, error: null }
            : { data: { session: null }, error: { message: 'Invalid login credentials' } },
      }),
      verifyToken: async () => null,
      supabaseConfigured: true,
    })

    // 5 failures trigger shared RPC lockout across subsequent requests
    for (let i = 0; i < 5; i += 1) {
      const bad = await request(app)
        .post('/api/auth/login')
        .send({ identifier: 'emp.alpha', password: 'WrongPassword1!' })
      expect(bad.status).toBe(401)
    }

    // Even with correct password, 6th request is blocked with 429 by shared RPC lockout
    const lockedRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'emp.alpha', password: 'CorrectPass123!' })
    expect(lockedRes.status).toBe(429)

    // After lockout expires/clears (fresh serverless instance after cooldown), successful login invokes clear_auth_failures RPC & updates last_login_at
    resetInMemoryAuthRateLimits()
    for (const [k, v] of rateBuckets.entries()) {
      if (k.startsWith('auth_id:')) rateBuckets.set(k, { ...v, lockedUntil: Date.now() - 1000 })
    }
    const okRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'emp.alpha', password: 'CorrectPass123!' })
    expect(okRes.status).toBe(200)
    expect(userRow.last_login_at).toBeTruthy()
    expect([...rateBuckets.keys()].some((k) => k.startsWith('auth_id:'))).toBe(false)
  })

  it('depends only on applied baseline migrations (001-007, 009-012), never 008 or draft 013, and keeps 011 mail helpers intact', () => {
    const baselineFiles = [
      '001_phase2_schema.sql',
      '002_rls_and_storage.sql',
      '003_project_document_isolation.sql',
      '004_phase3_gmail_prep.sql',
      '005_email_security_and_quota_hardening.sql',
      '006_client_and_project_rls_isolation.sql',
      '007_admin_audit_and_sync_rls.sql',
      '009_common_user_rls.sql',
      '010_gmail_oauth_states.sql',
      '011_internal_mail_server.sql',
      '012_fix_leads_permissions.sql',
    ]
    const baselineSql = baselineFiles
      .map((f) => fs.readFileSync(path.resolve('supabase/migrations', f), 'utf8'))
      .join('\n')

    const sql014 = fs.readFileSync(MIGRATION_014_PATH, 'utf8')
    const rollbackSql = fs.readFileSync(ROLLBACK_014_PATH, 'utf8')

    // All tables targeted by Migration 014 RLS/ALTER must exist in applied baseline (001-012)
    for (const tbl of [
      'users',
      'clients',
      'leads',
      'projects',
      'project_updates',
      'project_documents',
      'project_email_links',
      'communication_logs',
      'follow_ups',
      'conversations',
      'emails',
      'email_attachments',
      'activity_logs',
      'email_sync_history',
      'gmail_connections',
      'email_storage_reservations',
    ]) {
      expect(baselineSql).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`, 'i'))
    }

    // Required sequences & helper functions from 001/002/009 exist in baseline and remain defined after 014 & rollback
    for (const seq of ['client_code_seq', 'lead_code_seq', 'project_code_seq']) {
      expect(baselineSql).toContain(`public.${seq}`)
    }
    expect(baselineSql).toContain('CREATE OR REPLACE FUNCTION public.set_updated_at()')
    expect(sql014).toContain('CREATE OR REPLACE FUNCTION public.is_admin_user()')
    expect(sql014).toContain('CREATE OR REPLACE FUNCTION public.is_active_company_user()')
    expect(rollbackSql).toContain('CREATE OR REPLACE FUNCTION public.is_admin_user()')
    expect(rollbackSql).toContain('CREATE OR REPLACE FUNCTION public.is_active_company_user()')

    // Never reference unapplied Migration 008 objects in 014 or rollback
    for (const forbidden of ['client_portal_users', 'get_client_portal_profile', 'is_manager_user']) {
      expect(sql014).not.toContain(forbidden)
      expect(rollbackSql).not.toContain(forbidden)
    }

    // Application provisioningService queries match Migration 014 tables & RPC names verbatim
    const provSrc = fs.readFileSync(path.resolve('server/services/provisioningService.js'), 'utf8')
    for (const sym of [
      'check_auth_rate_limit',
      'record_auth_failure',
      'clear_auth_failures',
      'employee_credential_deliveries',
      'portal_id',
      'personal_email',
      'must_change_password',
      'last_login_at',
    ]) {
      expect(provSrc).toContain(sym)
      expect(sql014).toContain(sym)
    }
  })
})
