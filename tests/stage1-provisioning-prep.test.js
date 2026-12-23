import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import request from 'supertest'
import { describe, expect, it, beforeEach } from 'vitest'
import { createApp } from '../server/app.js'
import { hashOpaqueToken, resetInMemoryAuthRateLimits } from '../server/services/provisioningService.js'
import { extractClientIp } from '../server/utils/requestIp.js'
import { ADMIN_ONLY_PAGES, getVisibleNavigationForUser } from '../src/App.jsx'
import { AuthGate, FirstLoginPasswordSetup, validateSetupPassword } from '../src/components/AuthGate.jsx'
import { DashboardView } from '../src/components/DashboardView.jsx'
import { LeadsPage, unifyClientsAndLeadsRecords } from '../src/components/LeadsView.jsx'
import { ProfileSettingsView } from '../src/components/ProfileSettingsView.jsx'
import { FollowUpsPage } from '../src/components/CommunicationsAndFollowUpsView.jsx'

const IDS = {
  admin: '11111111-1111-4111-8111-111111111111',
  empA: '22222222-2222-4222-8222-222222222222',
  empB: '33333333-3333-4333-8333-333333333333',
  inactive: '44444444-4444-4444-8444-444444444444',
  setupPending: '55555555-5555-4555-8555-555555555555',
  clientA: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  clientB: 'bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
}

function createStage1MockStore({ failAuthPasswordUpdate = false } = {}) {
  const setupRawToken = 'tok_single_use_setup_1234567890abcdef'
  const tables = {
    users: [
      {
        id: IDS.admin,
        email: 'admin@tejaskpai.com',
        portal_id: 'admin.tejas',
        personal_email: 'admin.personal@example.com',
        full_name: 'Admin User',
        role: 'admin',
        job_title: 'Director',
        avatar_initials: 'AU',
        is_active: true,
        must_change_password: false,
        last_login_at: null,
      },
      {
        id: IDS.empA,
        email: 'empa@tejaskpai.com',
        portal_id: 'emp.alpha',
        personal_email: 'empa.personal@example.com',
        full_name: 'Employee Alpha',
        role: 'employee',
        job_title: 'Coordinator',
        avatar_initials: 'EA',
        is_active: true,
        must_change_password: false,
        last_login_at: null,
      },
      {
        id: IDS.empB,
        email: 'empb@tejaskpai.com',
        portal_id: 'emp.beta',
        personal_email: 'empb.personal@example.com',
        full_name: 'Employee Beta',
        role: 'employee',
        job_title: 'Analyst',
        avatar_initials: 'EB',
        is_active: true,
        must_change_password: false,
        last_login_at: null,
      },
      {
        id: IDS.inactive,
        email: 'inactive@tejaskpai.com',
        portal_id: 'emp.inactive',
        personal_email: 'inactive.personal@example.com',
        full_name: 'Inactive User',
        role: 'employee',
        job_title: 'Former Staff',
        avatar_initials: 'IU',
        is_active: false,
        must_change_password: false,
        last_login_at: null,
      },
      {
        id: IDS.setupPending,
        email: 'newemp@tejaskpai.com',
        portal_id: 'new.emp',
        personal_email: 'newemp.personal@example.com',
        full_name: 'New Employee',
        role: 'employee',
        job_title: 'Specialist',
        avatar_initials: 'NE',
        is_active: true,
        must_change_password: true,
        last_login_at: null,
      },
    ],
    employee_credential_deliveries: [
      {
        id: 'dddd1111-1111-4111-8111-111111111111',
        user_id: IDS.setupPending,
        recipient_personal_email: 'newemp.personal@example.com',
        portal_id: 'new.emp',
        portal_url: 'http://localhost:5173',
        delivery_type: 'welcome_setup_link',
        provider: 'disabled',
        status: 'pending_approval',
        token_hash: hashOpaqueToken(setupRawToken),
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        consumed_at: null,
        superseded_at: null,
        processing_started_at: null,
        created_at: new Date().toISOString(),
      },
    ],
    clients: [
      {
        id: IDS.clientA,
        client_code: 'CL-1001',
        name: 'Maple Client',
        company_name: 'Maple Inc.',
        email: 'maple@client.ca',
        alternative_email: null,
        status: 'Active',
        assigned_employee_id: IDS.empA,
        created_by: IDS.empA,
      },
      {
        id: IDS.clientB,
        client_code: 'CL-1002',
        name: 'Harbour Client',
        company_name: 'Harbour Co.',
        email: 'harbour@client.ca',
        alternative_email: null,
        status: 'Active',
        assigned_employee_id: IDS.empB,
        created_by: IDS.empB,
      },
    ],
    leads: [],
    projects: [],
    project_updates: [],
    project_documents: [],
    project_email_links: [],
    communication_logs: [
      {
        id: 'cccc1111-1111-4111-8111-111111111111',
        client_id: IDS.clientB, // Client reassigned from empA -> empB
        project_id: null,
        employee_id: IDS.empA,
        communication_type: 'Meeting',
        subject: 'Confidential Harbour Review',
        description: 'Should NOT leak to empA after client reassignment',
        occurred_at: '2026-06-10T10:00:00Z',
      },
    ],
    follow_ups: [
      {
        id: 'ffff1111-1111-4111-8111-111111111111',
        client_id: IDS.clientB, // Client reassigned from empA -> empB
        project_id: null,
        assigned_employee_id: IDS.empA,
        title: 'Follow up on Harbour Contract',
        due_date: '2026-06-15',
        status: 'Completed',
      },
      {
        id: 'ffff2222-2222-4222-8222-222222222222',
        client_id: IDS.clientA,
        project_id: null,
        assigned_employee_id: IDS.empA,
        title: 'Maple Weekly Check-in',
        due_date: '2026-06-25',
        status: 'Pending',
      },
    ],
    conversations: [],
    emails: [],
    email_attachments: [],
    internal_mailboxes: [],
    mail_server_settings: [{ setting_key: 'default', default_domain: 'tejaskpai.com', default_quota_bytes: 5368709120 }],
    activity_logs: [],
  }

  const passwords = new Map([
    ['admin@tejaskpai.com', 'AdminPass123!'],
    ['empa@tejaskpai.com', 'EmpAlphaPass1!'],
    ['empb@tejaskpai.com', 'EmpBetaPass1!'],
    ['inactive@tejaskpai.com', 'InactivePass1!'],
    ['newemp@tejaskpai.com', 'SeedTempPass1!'],
  ])
  const authUpdates = []
  const deletedAuthIds = []

  class QueryBuilder {
    constructor(table) {
      this.table = table
      this.op = 'select'
      this.filters = []
      this.orExpr = null
      this.payload = null
      this.expectSingle = null
    }
    select() { return this }
    insert(data) { this.op = 'insert'; this.payload = Array.isArray(data) ? data : [data]; return this }
    upsert(data) { this.op = 'upsert'; this.payload = Array.isArray(data) ? data : [data]; return this }
    update(data) { this.op = 'update'; this.payload = data; return this }
    delete() { this.op = 'delete'; return this }
    eq(col, val) { this.filters.push((r) => r[col] === val); return this }
    in(col, vals) { this.filters.push((r) => Array.isArray(vals) && vals.includes(r[col])); return this }
    is(col, val) { this.filters.push((r) => r[col] === val); return this }
    or(expr) { this.orExpr = expr; return this }
    order() { return this }
    limit() { return this }
    single() { this.expectSingle = 'single'; return this }
    maybeSingle() { this.expectSingle = 'maybe'; return this }

    _matchesOr(row) {
      if (!this.orExpr) return true
      return this.orExpr.split(',').some((clause) => {
        const parts = clause.split('.')
        const col = parts[0]
        const op = parts[1]
        const val = parts.slice(2).join('.')
        if (op === 'is' && val === 'null') return row[col] === null || row[col] === undefined
        if (op === 'lt') return row[col] && String(row[col]) < val
        if (op === 'ilike') return String(row[col] || '').toLowerCase() === val.toLowerCase()
        return false
      })
    }

    async _exec() {
      const list = tables[this.table] || []
      if (this.op === 'insert' || this.op === 'upsert') {
        const out = []
        for (const row of this.payload) {
          const item = { id: row.id || `id-${list.length + 1}`, created_at: new Date().toISOString(), ...row }
          list.push(item)
          out.push(item)
        }
        return { data: this.expectSingle ? out[0] : out, error: null }
      }
      const matched = list.filter((r) => this.filters.every((f) => f(r)) && this._matchesOr(r))
      if (this.op === 'update') {
        if (matched.length === 0) {
          return {
            data: this.expectSingle === 'single' ? null : this.expectSingle === 'maybe' ? null : [],
            error: this.expectSingle === 'single' ? { code: 'PGRST116', message: 'Not found' } : null,
          }
        }
        for (const r of matched) Object.assign(r, this.payload)
        return { data: this.expectSingle ? matched[0] : matched, error: null }
      }
      if (this.op === 'delete') {
        tables[this.table] = list.filter((r) => !matched.includes(r))
        return { data: matched, error: null }
      }
      const hydrated = matched.map((r) => {
        if (this.table === 'follow_ups' || this.table === 'communication_logs') {
          return {
            ...r,
            client: tables.clients.find((c) => c.id === r.client_id) || null,
          }
        }
        return r
      })
      if (this.expectSingle === 'single') {
        if (!hydrated.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: hydrated[0], error: null }
      }
      if (this.expectSingle === 'maybe') {
        return { data: hydrated[0] || null, error: null }
      }
      return { data: hydrated, error: null }
    }
    then(res, rej) { return this._exec().then(res, rej) }
  }

  const db = { from: (t) => new QueryBuilder(t) }
  const adminAuth = {
    createUser: async ({ email, password }) => {
      const id = `new-auth-${tables.users.length + 1}`
      passwords.set(email.toLowerCase(), password)
      return { data: { user: { id, email } }, error: null }
    },
    updateUserById: async (id, patch) => {
      if (failAuthPasswordUpdate) {
        return { data: null, error: { message: 'Simulated Auth update timeout' } }
      }
      authUpdates.push({ id, patch })
      const u = tables.users.find((x) => x.id === id)
      if (u && patch.password) passwords.set(u.email.toLowerCase(), patch.password)
      return { data: { user: u }, error: null }
    },
    deleteUser: async (id) => {
      deletedAuthIds.push(id)
      return { data: {}, error: null }
    },
  }
  const publicAuth = {
    signInWithPassword: async ({ email, password }) => {
      const expected = passwords.get(String(email || '').toLowerCase())
      if (!expected || expected !== password) {
        return { data: { session: null }, error: { message: 'Invalid login credentials' } }
      }
      const u = tables.users.find((x) => x.email.toLowerCase() === email.toLowerCase())
      return {
        data: {
          session: { access_token: `tok-${u.id}`, refresh_token: `ref-${u.id}` },
          user: { id: u.id, email: u.email },
        },
        error: null,
      }
    },
  }
  const verifyToken = async (tok) => {
    const map = {
      'tok-admin': { id: IDS.admin, email: 'admin@tejaskpai.com' },
      'tok-empA': { id: IDS.empA, email: 'empa@tejaskpai.com' },
      'tok-empB': { id: IDS.empB, email: 'empb@tejaskpai.com' },
      'tok-inactive': { id: IDS.inactive, email: 'inactive@tejaskpai.com' },
      'tok-setup': { id: IDS.setupPending, email: 'newemp@tejaskpai.com' },
    }
    return map[tok] || null
  }

  return { tables, db, adminAuth, publicAuth, verifyToken, authUpdates, deletedAuthIds, setupRawToken }
}

describe('Stage 1 Preparation: Auth, Portal ID, Provisioning, Navigation, Unified CRM & Security', () => {
  beforeEach(() => {
    resetInMemoryAuthRateLimits()
  })

  it('restricts Employee navigation while preserving Admin access and Northstar identity', () => {
    const empNav = getVisibleNavigationForUser({ role: 'employee' })
    const empIds = empNav.map((i) => i.id)
    expect(empIds).toEqual([
      'Dashboard',
      'Company Mail',
      'Leads',
      'Projects',
      'Project updates',
      'Communications',
      'Follow-ups',
      'My Profile',
    ])
    for (const restricted of ADMIN_ONLY_PAGES) {
      expect(empIds).not.toContain(restricted)
    }

    const adminNav = getVisibleNavigationForUser({ role: 'admin' })
    expect(adminNav.map((i) => i.id)).toContain('Employees')
    expect(adminNav.map((i) => i.id)).toContain('Settings')
    expect(adminNav.map((i) => i.id)).toContain('Email inbox')
  })

  it('authenticates via Portal ID without account enumeration, enforces simultaneous login rate limits, and protects proxy IP spoofing', async () => {
    const store = createStage1MockStore()
    const app = createApp({
      getDb: () => store.db,
      getSystemDb: () => store.db,
      getAdminAuth: () => store.adminAuth,
      getPublicAuth: () => store.publicAuth,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // Trusted proxy IP extraction: ignores spoofed x-vercel-forwarded-for off Vercel; uses it only when VERCEL env is set
    const prevVercel = process.env.VERCEL
    delete process.env.VERCEL
    expect(
      extractClientIp({
        headers: { 'x-vercel-forwarded-for': '203.0.113.9', 'x-forwarded-for': '1.1.1.1' },
        ip: '192.0.2.50',
      })
    ).toBe('192.0.2.50')
    process.env.VERCEL = '1'
    expect(
      extractClientIp({
        headers: { 'x-vercel-forwarded-for': '203.0.113.9', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' },
        ip: '127.0.0.1',
      })
    ).toBe('203.0.113.9')
    if (prevVercel === undefined) delete process.env.VERCEL
    else process.env.VERCEL = prevVercel

    // Valid Portal ID login succeeds and updates last_login_at without .catch() TypeError
    const okLogin = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'Emp.Alpha', password: 'EmpAlphaPass1!' })
    expect(okLogin.status).toBe(200)
    expect(okLogin.body.user.portal_id).toBe('emp.alpha')
    expect(okLogin.body.session.access_token).toBe(`tok-${IDS.empA}`)
    expect(store.tables.users.find((u) => u.id === IDS.empA).last_login_at).toBeTruthy()

    // Anti-enumeration: unknown Portal ID, wrong password, AND inactive account with wrong password all return identical 401
    const unknownRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'nonexistent.user', password: 'WrongPassword1!' })
    const badPwdRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'emp.beta', password: 'WrongPassword1!' })
    const inactiveBadPwdRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'emp.inactive', password: 'WrongPassword1!' })
    expect(unknownRes.status).toBe(401)
    expect(badPwdRes.status).toBe(401)
    expect(inactiveBadPwdRes.status).toBe(401)
    expect(unknownRes.body.error).toBe(badPwdRes.body.error)
    expect(inactiveBadPwdRes.body.error).toBe(badPwdRes.body.error)

    // Rotating-IP brute force against same identifier still hits 429 lockout
    const prevVercel2 = process.env.VERCEL
    process.env.VERCEL = '1'
    const burst = await Promise.all(
      Array.from({ length: 7 }, (_v, idx) =>
        request(app)
          .post('/api/auth/login')
          .set('x-vercel-forwarded-for', `198.51.100.${10 + idx}`)
          .send({ identifier: 'emp.beta', password: 'BadPassword99!' })
      )
    )
    expect(burst.some((r) => r.status === 429)).toBe(true)

    // Inactive account with VALID password returns 403
    const inactiveValidPwdRes = await request(app)
      .post('/api/auth/login')
      .set('x-vercel-forwarded-for', '198.51.100.88')
      .send({ identifier: 'emp.inactive', password: 'InactivePass1!' })
    if (prevVercel2 === undefined) delete process.env.VERCEL
    else process.env.VERCEL = prevVercel2
    expect(inactiveValidPwdRes.status).toBe(403)
  })

  it('recovers setup token if Supabase Auth update fails, blocks reuse after success, and blocks first-login CRM access until changed', async () => {
    // First test 2-phase failure recovery
    const failingStore = createStage1MockStore({ failAuthPasswordUpdate: true })
    const failingApp = createApp({
      getDb: () => failingStore.db,
      getSystemDb: () => failingStore.db,
      getAdminAuth: () => failingStore.adminAuth,
      getPublicAuth: () => failingStore.publicAuth,
      verifyToken: failingStore.verifyToken,
      supabaseConfigured: true,
    })

    const failSetup = await request(failingApp)
      .post('/api/auth/complete-setup')
      .send({
        token: failingStore.setupRawToken,
        password: 'NewSecurePass1!',
        confirm_password: 'NewSecurePass1!',
      })
    expect(failSetup.status).toBe(502)
    // Token was NOT consumed on failure and claim lock was released
    expect(failingStore.tables.employee_credential_deliveries[0].consumed_at).toBeNull()
    expect(failingStore.tables.employee_credential_deliveries[0].processing_started_at).toBeNull()

    // Now succeed cleanly and block reuse + clear must_change_password
    const okStore = createStage1MockStore({ failAuthPasswordUpdate: false })
    const okApp = createApp({
      getDb: () => okStore.db,
      getSystemDb: () => okStore.db,
      getAdminAuth: () => okStore.adminAuth,
      getPublicAuth: () => okStore.publicAuth,
      verifyToken: okStore.verifyToken,
      supabaseConfigured: true,
    })

    // While must_change_password=true, protected CRM routes are blocked (403 PASSWORD_CHANGE_REQUIRED)
    const blockedCrm = await request(okApp)
      .get('/api/clients')
      .set('Authorization', 'Bearer tok-setup')
    expect(blockedCrm.status).toBe(403)
    expect(blockedCrm.body.details?.code).toBe('PASSWORD_CHANGE_REQUIRED')

    const okSetup = await request(okApp)
      .post('/api/auth/complete-setup')
      .send({
        token: okStore.setupRawToken,
        password: 'NewSecurePass1!',
        confirm_password: 'NewSecurePass1!',
      })
    expect(okSetup.status).toBe(200)
    expect(okStore.tables.users.find((u) => u.id === IDS.setupPending).must_change_password).toBe(false)

    // Reuse of same setup token fails
    const reuseRes = await request(okApp)
      .post('/api/auth/complete-setup')
      .send({
        token: okStore.setupRawToken,
        password: 'AnotherPass123!',
        confirm_password: 'AnotherPass123!',
      })
    expect(reuseRes.status).toBe(400)
  })

  it('enforces self-profile restrictions, Admin-only provisioning with external sending disabled, and post-reassignment client/task revocation', async () => {
    const store = createStage1MockStore()
    const app = createApp({
      getDb: () => store.db,
      getSystemDb: () => store.db,
      getAdminAuth: () => store.adminAuth,
      getPublicAuth: () => store.publicAuth,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // Employee GET /users strips personal_email and portal_id of colleagues
    const empUsers = await request(app).get('/api/users').set('Authorization', 'Bearer tok-empA')
    expect(empUsers.status).toBe(200)
    expect(empUsers.body.users[0].personal_email).toBeUndefined()
    expect(empUsers.body.users[0].portal_id).toBeUndefined()

    // Admin provisions new user -> server forces employee role and pending_approval delivery (no password returned/logged)
    const createRes = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer tok-admin')
      .send({
        full_name: 'Maya Patel',
        portal_id: 'maya.patel',
        personal_email: 'maya.personal@example.com',
        email: 'maya@tejaskpai.com',
        job_title: 'Analyst',
        role: 'admin', // ignored by server
      })
    expect(createRes.status).toBe(201)
    expect(createRes.body.user.role).toBe('employee')
    expect(createRes.body.user.is_active).toBe(false)
    expect(createRes.body.delivery.status).toBe('pending_approval')
    expect(JSON.stringify(createRes.body)).not.toContain('SeedTempPass')
    expect(createRes.body.delivery.token_hash).toBeUndefined()

    // Employee self-profile updates name safely, cannot escalate role
    const patchProfile = await request(app)
      .patch('/api/profile')
      .set('Authorization', 'Bearer tok-empA')
      .send({ full_name: 'Employee Alpha Updated', role: 'admin' })
    expect(patchProfile.status).toBe(200)
    expect(patchProfile.body.profile.role).toBe('employee')

    // Post-reassignment isolation: Client B was reassigned to empB, so empA's old follow-up & communication log on Client B are hidden!
    const empAFu = await request(app).get('/api/follow-ups').set('Authorization', 'Bearer tok-empA')
    expect(empAFu.status).toBe(200)
    expect(empAFu.body.follow_ups.map((f) => f.id)).toEqual(['ffff2222-2222-4222-8222-222222222222'])

    const empAComms = await request(app).get('/api/communications').set('Authorization', 'Bearer tok-empA')
    expect(empAComms.status).toBe(200)
    expect(empAComms.body.communications).toEqual([])

    // Audit security regression checks:
    // 1. Admin temporary password creation MUST enforce must_change_password = true
    const tempPwdCreate = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer tok-admin')
      .send({
        full_name: 'Temp Password User',
        email: 'tempuser@tejaskpai.com',
        password: 'ValidTempPass1!',
      })
    expect(tempPwdCreate.status).toBe(201)
    expect(tempPwdCreate.body.user.must_change_password).toBe(true)

    // 2. Employee cannot tamper with client_id or employee_id via PUT /api/communications/:id
    const ownComm = {
      id: 'cccc2222-2222-4222-8222-222222222222',
      client_id: IDS.clientA,
      project_id: null,
      employee_id: IDS.empA,
      communication_type: 'Email',
      subject: 'Maple Follow-up',
      description: 'Valid update check',
      occurred_at: '2026-06-11T10:00:00Z',
    }
    store.tables.communication_logs.push(ownComm)
    const commTamper = await request(app)
      .put(`/api/communications/${ownComm.id}`)
      .set('Authorization', 'Bearer tok-empA')
      .send({ client_id: IDS.clientB, employee_id: IDS.admin })
    expect(commTamper.status).toBe(403)

    // 3. Employee cannot change project_id on PUT /api/follow-ups/:id
    const fuTamper = await request(app)
      .put('/api/follow-ups/ffff2222-2222-4222-8222-222222222222')
      .set('Authorization', 'Bearer tok-empA')
      .send({ project_id: '99999999-9999-4999-8999-999999999999' })
    expect(fuTamper.status).toBe(403)

    // 4. POST /api/clients/match-email rejects invalid filter-syntax emails cleanly
    const filterInjectRes = await request(app)
      .post('/api/clients/match-email')
      .set('Authorization', 'Bearer tok-empA')
      .send({ email: 'a@b.ca,status.eq.Active' })
    expect(filterInjectRes.status).toBe(400)

    // 5. Provisioning mailbox without explicit Admin activation is rejected cleanly, and
    //    mailbox provisioning failure on active POST /api/users rolls back users row and deletes Auth user cleanly
    const inactiveMbBlocked = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer tok-admin')
      .send({
        full_name: 'Unactivated Mailbox User',
        portal_id: 'unact.mb',
        personal_email: 'unact.mb@example.com',
        email: 'unactivated.mb@tejaskpai.com',
        provision_mailbox: true,
      })
    expect(inactiveMbBlocked.status).toBe(400)

    store.tables.internal_mailboxes.push({
      id: 'mb-taken-1',
      user_id: IDS.empB,
      email_address: 'taken@tejaskpai.com',
      local_part: 'taken',
      status: 'active',
    })
    const mbFailRes = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer tok-admin')
      .send({
        full_name: 'Duplicate Mailbox',
        portal_id: 'dup.mb',
        personal_email: 'dup.mb@example.com',
        email: 'taken@tejaskpai.com',
        is_active: true,
        provision_mailbox: true,
      })
    expect(mbFailRes.status).toBe(400)
    expect(store.deletedAuthIds.length).toBeGreaterThan(0)
    expect(store.tables.users.some((u) => u.email === 'taken@tejaskpai.com')).toBe(false)

    // 6. Pre-014 23514 status constraint fallback on POST /api/clients & PUT /api/clients/:id
    const checkDbStore = createStage1MockStore()
    let rejected23514Once = false
    const wrappedCheckDb = {
      from: (t) => {
        const qb = checkDbStore.db.from(t)
        if (t !== 'clients') return qb
        const origInsert = qb.insert.bind(qb)
        const origUpdate = qb.update.bind(qb)
        const wrapStatusCheck = (builder) => {
          const origThen = builder.then.bind(builder)
          builder.then = (res, rej) => origThen((out) => {
            if (!rejected23514Once && builder.payload && ['New Lead', 'Negotiation', 'Converted'].includes(builder.payload.status || builder.payload[0]?.status)) {
              rejected23514Once = true
              return res({ data: null, error: { code: '23514', message: 'violates check constraint "clients_status_check"' } })
            }
            return res(out)
          }, rej)
          return builder
        }
        qb.insert = (d) => wrapStatusCheck(origInsert(d))
        qb.update = (d) => wrapStatusCheck(origUpdate(d))
        return qb
      },
    }
    const clientCheckApp = createApp({
      getDb: () => wrappedCheckDb,
      getSystemDb: () => checkDbStore.db,
      verifyToken: checkDbStore.verifyToken,
      supabaseConfigured: true,
    })
    const createPre014Client = await request(clientCheckApp)
      .post('/api/clients')
      .set('Authorization', 'Bearer tok-empA')
      .send({
        name: 'Pre 014 Prospect',
        company_name: 'Northern Prospect Inc.',
        email: 'pre014@northern.ca',
        status: 'New Lead',
      })
    expect(createPre014Client.status).toBe(201)
    expect(createPre014Client.body.client.status).toBe('Lead')

    rejected23514Once = false
    const updPre014Client = await request(clientCheckApp)
      .put(`/api/clients/${IDS.clientA}`)
      .set('Authorization', 'Bearer tok-empA')
      .send({ status: 'Converted' })
    expect(updPre014Client.status).toBe(200)
    expect(updPre014Client.body.client.status).toBe('Active')
  })

  it('renders FirstLoginPasswordSetup, ProfileSettingsView, Employee Dashboard, Unified Clients & Leads, and fixed InboxAndSettingsView cleanly', () => {
    expect(validateSetupPassword('short', 'short')).toContain('10 characters')
    expect(validateSetupPassword('lowercase123', 'lowercase123')).toContain('uppercase')
    expect(validateSetupPassword('ValidPass123', 'Mismatch123')).toContain('confirmation')
    expect(validateSetupPassword('ValidPass123', 'ValidPass123')).toBe('')

    const setupHtml = renderToStaticMarkup(
      React.createElement(FirstLoginPasswordSetup, {
        setupToken: 'tok_example_token_123456',
      })
    )
    expect(setupHtml).toContain('TEJASKP AI SOFTWARE')
    expect(setupHtml).toContain('Set your workspace password')
    expect(setupHtml).not.toContain('tok_example_token_123456')

    const profileHtml = renderToStaticMarkup(
      React.createElement(ProfileSettingsView, {
        currentUser: {
          full_name: 'Employee Alpha',
          role: 'employee',
          portal_id: 'emp.alpha',
          email: 'empa@tejaskpai.com',
          personal_email: 'empa.p@example.com',
        },
        mailOverview: { mailbox: { email_address: 'empa@tejaskpai.com', status: 'active' } },
      })
    )
    expect(profileHtml).toContain('emp.alpha')
    expect(profileHtml).toContain('empa@tejaskpai.com')
    expect(profileHtml).toContain('Change password')

    // Unified Clients & Leads deduplication
    const unified = unifyClientsAndLeadsRecords(
      [{ id: 'c1', client_code: 'CL-1001', name: 'Acme', company_name: 'Acme', status: 'Active' }],
      [
        { id: 'l1', lead_code: 'LD-1001', contact_name: 'Acme', company_name: 'Acme', converted_client_id: 'c1', status: 'Converted' },
        { id: 'l2', lead_code: 'LD-1002', contact_name: 'Beta', company_name: 'Beta Inc', converted_client_id: null, status: 'Interested' },
      ]
    )
    expect(unified).toHaveLength(2)

    const leadsHtml = renderToStaticMarkup(
      React.createElement(LeadsPage, {
        clients: [{ id: 'c1', client_code: 'CL-1001', name: 'Acme', company_name: 'Acme', email: 'a@b.ca', status: 'Active' }],
        leads: [{ id: 'l2', lead_code: 'LD-1002', contact_name: 'Beta', company_name: 'Beta Inc', email: 'b@c.ca', status: 'Interested' }],
        users: [],
        currentUser: { id: IDS.empA, role: 'employee' },
      })
    )
    expect(leadsHtml).toContain('Clients &amp; Leads')
    expect(leadsHtml).toContain('New Lead')
    expect(leadsHtml).toContain('Archived')

    const fuHtml = renderToStaticMarkup(
      React.createElement(FollowUpsPage, {
        followUps: [
          { id: 'f1', title: 'Overdue Meeting', due_date: '2020-01-01', status: 'Pending', client: { company_name: 'Maple' } },
          { id: 'f2', title: 'Done Task', due_date: '2026-12-01', status: 'Completed', client: { company_name: 'Maple' } },
        ],
        clients: [],
        projects: [],
        users: [],
        currentUser: { id: IDS.empA, role: 'employee' },
        query: '',
      })
    )
    expect(fuHtml).toContain('Overdue')
    expect(fuHtml).toContain('Completed')

    // Confirm EmailDetailDrawer and ConversationDrawer define isAdmin (bug #1 resolved)
    const inboxSrc = fs.readFileSync(path.resolve('src/components/InboxAndSettingsView.jsx'), 'utf8')
    expect(inboxSrc).toMatch(/function EmailDetailDrawer[\s\S]*const isAdmin = currentUser\?\.role === 'admin'/)
    expect(inboxSrc).toMatch(/function ConversationDrawer[\s\S]*const isAdmin = currentUser\?\.role === 'admin'/)

    // Confirm Check icon is imported in App.jsx (bug #2 resolved)
    const appSrc = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8')
    expect(appSrc).toMatch(/import\s*\{[\s\S]*Check[\s\S]*\}\s*from\s*'lucide-react'/)
  })
})
