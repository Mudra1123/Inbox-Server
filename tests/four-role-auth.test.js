import { describe, expect, it } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createApp } from '../server/app.js'
import { verifyOrClearWorkspaceSession } from '../src/App.jsx'
import { AuthGate, authenticateWorkspaceUser } from '../src/components/AuthGate.jsx'
import { DashboardView } from '../src/components/DashboardView.jsx'

const USER_1_ID = '13c953ba-6634-4579-a4de-622a09aa5c11'
const USER_2_ID = '1e2a4a11-76e3-40d9-905e-789a4e3d4631'
const INACTIVE_ID = '66666666-6666-4666-8666-666666666666'
const CLIENT_ALPHA_ID = 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const CLIENT_BETA_ID = 'bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const PROJECT_ALPHA_ID = 'pppp1111-pppp-4ppp-8ppp-ppppppppppp1'

function createCommonUserStore() {
  const tables = {
    users: [
      {
        id: USER_1_ID,
        email: 'salesandmarketing@tejaskpaisoftware.com',
        full_name: 'Primary User',
        role: 'admin',
        job_title: 'Team Member',
        avatar_initials: 'PU',
        is_active: true,
      },
      {
        id: USER_2_ID,
        email: 'mp.aot39@gmail.com',
        full_name: 'Secondary User',
        role: 'employee',
        job_title: 'Team Member',
        avatar_initials: 'SU',
        is_active: true,
      },
      {
        id: INACTIVE_ID,
        email: 'disabled@northstar.ca',
        full_name: 'Disabled User',
        role: 'employee',
        job_title: 'Team Member',
        avatar_initials: 'DU',
        is_active: false,
      },
    ],
    clients: [
      {
        id: CLIENT_ALPHA_ID,
        client_code: 'CL-1001',
        name: 'Claire Tremblay',
        company_name: 'Alpha Maple Studio',
        email: 'portal@alphamaple.ca',
        country: 'Canada',
        status: 'Active',
        date_added: '2026-02-01',
        assigned_employee_id: USER_2_ID,
        created_by: USER_2_ID,
      },
      {
        id: CLIENT_BETA_ID,
        client_code: 'CL-1002',
        name: 'Liam Gagnon',
        company_name: 'Beta Pines Logistics',
        email: 'contact@betapines.ca',
        country: 'Canada',
        status: 'Active',
        date_added: '2026-02-15',
        assigned_employee_id: USER_1_ID,
        created_by: USER_1_ID,
      },
    ],
    leads: [],
    projects: [
      {
        id: PROJECT_ALPHA_ID,
        project_code: 'PRJ-0001',
        name: 'Alpha Brand Website',
        client_id: CLIENT_ALPHA_ID,
        assigned_employee_id: USER_2_ID,
        created_by: USER_2_ID,
        status: 'In Progress',
        progress: 65,
        assigned_date: '2026-02-05',
      },
    ],
    project_updates: [],
    project_documents: [],
    project_email_links: [],
    communication_logs: [],
    follow_ups: [],
    conversations: [],
    emails: [],
    email_attachments: [],
    gmail_connections: [],
    email_sync_history: [],
    email_storage_reservations: [],
    activity_logs: [],
  }

  class QueryBuilder {
    constructor(table) {
      this.table = table
      this.op = 'select'
      this.filters = []
      this.payload = null
      this.singleMode = null
      this.orderBy = null
      this.limitCount = null
    }

    select() { return this }
    insert(rows) {
      this.op = 'insert'
      this.payload = Array.isArray(rows) ? rows : [rows]
      return this
    }
    update(patch) {
      this.op = 'update'
      this.payload = patch
      return this
    }
    upsert(rows) {
      this.op = 'upsert'
      this.payload = Array.isArray(rows) ? rows : [rows]
      return this
    }
    delete() {
      this.op = 'delete'
      return this
    }
    eq(col, val) {
      this.filters.push((row) => row[col] === val)
      return this
    }
    neq(col, val) {
      this.filters.push((row) => row[col] !== val)
      return this
    }
    in(col, vals) {
      const set = new Set(vals || [])
      this.filters.push((row) => set.has(row[col]))
      return this
    }
    or(expr) {
      const parts = String(expr || '').split(',').map((p) => p.trim()).filter(Boolean)
      this.filters.push((row) =>
        parts.some((p) => {
          const [col, op, ...rest] = p.split('.')
          const val = rest.join('.')
          if (op === 'ilike') return String(row[col] || '').toLowerCase() === val.toLowerCase()
          if (op === 'eq') return row[col] === val
          return false
        })
      )
      return this
    }
    order() { return this }
    limit(n) { this.limitCount = n; return this }
    maybeSingle() { this.singleMode = 'maybeSingle'; return this }
    single() { this.singleMode = 'single'; return this }

    enrich(row) {
      if (!row) return row
      const copy = { ...row }
      if (this.table === 'clients') {
        copy.assigned_employee = tables.users.find((u) => u.id === row.assigned_employee_id) || null
      }
      if (this.table === 'projects') {
        copy.client = tables.clients.find((c) => c.id === row.client_id) || null
        copy.assigned_employee = tables.users.find((u) => u.id === row.assigned_employee_id) || null
      }
      return copy
    }

    exec() {
      const rows = tables[this.table] || []
      const match = (r) => this.filters.every((fn) => fn(r))

      if (this.op === 'insert' || this.op === 'upsert') {
        const inserted = this.payload.map((item, idx) => {
          const row = { created_at: item.created_at || new Date().toISOString(), ...item, id: item.id || crypto.randomUUID() }
          if (this.table === 'clients' && !row.client_code) row.client_code = `CL-${2000 + rows.length + idx}`
          if (this.table === 'projects' && !row.project_code) row.project_code = `PRJ-${2000 + rows.length + idx}`
          rows.push(row)
          return this.enrich(row)
        })
        return { data: this.singleMode ? inserted[0] || null : inserted, error: null }
      }

      if (this.op === 'update') {
        const updated = []
        for (let i = 0; i < rows.length; i++) {
          if (match(rows[i])) {
            rows[i] = { ...rows[i], ...this.payload }
            updated.push(this.enrich(rows[i]))
          }
        }
        return { data: this.singleMode ? updated[0] || null : updated, error: null }
      }

      if (this.op === 'delete') {
        const remaining = []
        const deleted = []
        for (const row of rows) {
          if (match(row)) deleted.push(row)
          else remaining.push(row)
        }
        tables[this.table] = remaining
        return { data: deleted, error: null }
      }

      let result = rows.filter(match).map((r) => this.enrich(r))
      if (this.limitCount != null) result = result.slice(0, this.limitCount)
      if (this.singleMode === 'maybeSingle') return { data: result[0] || null, error: null }
      if (this.singleMode === 'single') {
        if (!result[0]) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: result[0], error: null }
      }
      return { data: result, error: null }
    }

    then(resolve, reject) {
      return Promise.resolve(this.exec()).then(resolve, reject)
    }
  }

  return {
    tables,
    db: {
      from: (table) => new QueryBuilder(table),
      rpc: async () => ({ data: null, error: null }),
    },
    storage: {
      from: (bucket) => ({
        createSignedUrl: async (filePath, ttl) => ({
          data: { signedUrl: `https://signed.supabase.local/${bucket}/${filePath}?ttl=${ttl}` },
          error: null,
        }),
      }),
    },
    adminAuth: {
      createUser: async ({ email, user_metadata }) => ({
        data: { user: { id: crypto.randomUUID(), email, user_metadata } },
        error: null,
      }),
    },
    tokenMap: {
      'tok-user-1': { id: USER_1_ID, email: 'salesandmarketing@tejaskpaisoftware.com' },
      'tok-user-2': { id: USER_2_ID, email: 'mp.aot39@gmail.com' },
      'tok-inactive': { id: INACTIVE_ID, email: 'disabled@northstar.ca' },
    },
  }
}

describe('One common user type: unified login, single dashboard & uniform authenticated access', () => {
  function buildApp() {
    const store = createCommonUserStore()
    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      getAdminAuth: () => store.adminAuth,
      verifyToken: async (token) => store.tokenMap[token] || null,
      supabaseConfigured: true,
    })
    return { app, store }
  }

  it('authenticates all active users through one common flow without role selection and signs out inactive sessions', async () => {
    const { app } = buildApp()

    for (const c of [
      { email: 'salesandmarketing@tejaskpaisoftware.com', token: 'tok-user-1' },
      { email: 'mp.aot39@gmail.com', token: 'tok-user-2' },
    ]) {
      let signOutCount = 0
      const res = await authenticateWorkspaceUser({
        email: c.email,
        password: 'ValidPassword123',
        supabaseClient: {
          auth: {
            signInWithPassword: async () => ({ data: { session: { access_token: c.token } }, error: null }),
            signOut: async () => { signOutCount += 1; return { error: null } },
          },
        },
        fetchUserProfile: async (accessToken) => {
          const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`)
          if (me.status !== 200) throw new Error(me.body.error || 'Denied')
          return me.body
        },
      })
      expect(res.user.is_active).toBe(true)
      expect(signOutCount).toBe(0)
    }

    let inactiveSignedOut = false
    await expect(
      authenticateWorkspaceUser({
        email: 'disabled@northstar.ca',
        password: 'ValidPassword123',
        supabaseClient: {
          auth: {
            signInWithPassword: async () => ({ data: { session: { access_token: 'tok-inactive' } }, error: null }),
            signOut: async () => { inactiveSignedOut = true; return { error: null } },
          },
        },
        fetchUserProfile: async (accessToken) => {
          const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`)
          if (me.status !== 200) throw new Error(me.body.error || 'Denied')
          return me.body
        },
      })
    ).rejects.toThrow(/inactive|deactivated|pending/i)
    expect(inactiveSignedOut).toBe(true)

    let reloadSignOutCalls = 0
    const reloadCheck = await verifyOrClearWorkspaceSession({
      fetchMe: async () => {
        const err = new Error('Your account is pending activation or has been deactivated.')
        err.status = 403
        throw err
      },
      supabaseClient: { auth: { signOut: async () => { reloadSignOutCalls += 1 } } },
    })
    expect(reloadCheck.ok).toBe(false)
    expect(reloadCheck.rejected).toBe(true)
    expect(reloadSignOutCalls).toBe(1)
  })

  it('enforces admin-only routes vs employee assigned-only API permissions while blocking unauthenticated requests', async () => {
    const { app } = buildApp()

    const sharedRoutes = [
      ['get', '/api/clients'],
      ['get', '/api/leads'],
      ['get', '/api/projects'],
      ['get', '/api/communications'],
      ['get', '/api/follow-ups'],
      ['get', '/api/emails'],
      ['get', '/api/conversations'],
      ['get', '/api/reports/dashboard'],
      ['get', '/api/users'],
    ]

    for (const [method, url] of sharedRoutes) {
      expect((await request(app)[method](url)).status).toBe(401)
      expect((await request(app)[method](url).set('Authorization', 'Bearer tok-inactive')).status).toBe(403)
      expect((await request(app)[method](url).set('Authorization', 'Bearer tok-user-1')).status).toBe(200)
      expect((await request(app)[method](url).set('Authorization', 'Bearer tok-user-2')).status).toBe(200)
    }

    const adminOnlyRoutes = [
      ['get', '/api/gmail/status'],
      ['get', '/api/activity-logs'],
      ['get', '/api/email-sync-history'],
      ['get', '/api/reports/monthly'],
      ['get', '/api/reports/clients'],
      ['get', '/api/reports/projects'],
      ['get', '/api/reports/export'],
    ]

    for (const [method, url] of adminOnlyRoutes) {
      expect((await request(app)[method](url)).status).toBe(401)
      expect((await request(app)[method](url).set('Authorization', 'Bearer tok-inactive')).status).toBe(403)
      expect((await request(app)[method](url).set('Authorization', 'Bearer tok-user-1')).status).toBe(200)
      expect((await request(app)[method](url).set('Authorization', 'Bearer tok-user-2')).status).toBe(403)
    }

    // Separate Client Portal / Manager role endpoints are no longer active
    expect((await request(app).get('/api/client-portal/overview').set('Authorization', 'Bearer tok-user-1')).status).toBe(404)
    expect((await request(app).get('/api/admin/client-portal-links').set('Authorization', 'Bearer tok-user-1')).status).toBe(404)

    // Duplicate email error does not leak company_name; employee cannot assign inactive/other user; admin validates active assignee
    const dupRes = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer tok-user-2')
      .send({ name: 'Dup Contact', company_name: 'Dup Co', email: 'contact@betapines.ca' })
    expect(dupRes.status).toBe(409)
    expect(dupRes.body.error).not.toContain('Beta Pines Logistics')

    const badAssigneeAdmin = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer tok-user-1')
      .send({ name: 'Bad', company_name: 'Bad Co', email: 'bad@co.ca', assigned_employee_id: INACTIVE_ID })
    expect(badAssigneeAdmin.status).toBe(400)

    const crossAssignEmp = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer tok-user-2')
      .send({ name: 'Bad', company_name: 'Bad Co', email: 'bad@co.ca', assigned_employee_id: INACTIVE_ID })
    expect(crossAssignEmp.status).toBe(403)

    const selfDeactivate = await request(app)
      .put(`/api/users/${USER_1_ID}`)
      .set('Authorization', 'Bearer tok-user-1')
      .send({ is_active: false })
    expect(selfDeactivate.status).toBe(403)
  })

  it('renders a single AuthGate login screen (no role selector, no public signup) and role-appropriate DashboardView', () => {
    const authHtml = renderToStaticMarkup(
      React.createElement(AuthGate, {
        supabaseClient: { auth: {} },
        onAuthenticated: () => {},
      })
    )
    expect(authHtml).toContain('Sign in to workspace')
    expect(authHtml).toContain('Portal ID or email')
    expect(authHtml).toContain('aria-label="Show password"')
    expect(authHtml).not.toContain('Select Login Role')
    expect(authHtml).not.toContain('name="loginRole"')
    expect(authHtml).not.toContain('Register team access')

    const adminDashHtml = renderToStaticMarkup(
      React.createElement(DashboardView, {
        data: { kpis: { total_projects: 1, ongoing_projects: 1 } },
        user: { id: USER_1_ID, full_name: 'Primary User', role: 'admin' },
        users: [
          { id: USER_1_ID, full_name: 'Primary User', email: 'primary@tejaskpai.com', is_active: true },
          { id: USER_2_ID, full_name: 'Secondary User', email: 'secondary@tejaskpai.com', is_active: true },
        ],
        projects: [{ id: 'proj-1', name: 'Portal Rollout', status: 'Ongoing' }],
        gmailStatus: { status: 'Not Connected', oauth_configured: false, read_only: true },
        loading: false,
        onOpenPage: () => {},
      })
    )
    expect(adminDashHtml).not.toContain('Welcome back')
    expect(adminDashHtml).toContain('EMAILS SENT')
    expect(adminDashHtml).toContain('EMAILS RECEIVED')
    expect(adminDashHtml).toContain('DELIVERY RATE')
    expect(adminDashHtml).toContain('BOUNCE RATE')
    expect(adminDashHtml).toContain('Projects &amp; Delivery')
    expect(adminDashHtml).toContain('Mailboxes')
    expect(adminDashHtml).toContain('Portal Activity &amp; Mail Analytics')
    expect(adminDashHtml).not.toContain('Add Domain')

    const empDashHtml = renderToStaticMarkup(
      React.createElement(DashboardView, {
        data: { kpis: { total_projects: 1, ongoing_projects: 1 } },
        user: { id: USER_2_ID, full_name: 'Secondary User', role: 'employee' },
        clients: [{ id: 'c1', company_name: 'Maple Studio', email: 'c@maple.ca', status: 'Active' }],
        projects: [{ id: 'proj-1', name: 'Portal Rollout', status: 'In Progress' }],
        followUps: [],
        mailOverview: null,
        loading: false,
        onOpenPage: () => {},
      })
    )
    expect(empDashHtml).toContain('MY ASSIGNED CLIENTS')
    expect(empDashHtml).toContain('MY ACTIVE PROJECTS')
    expect(empDashHtml).toContain('PENDING / OVERDUE TASKS')
    expect(empDashHtml).toContain('COMPLETED TASKS')
    expect(empDashHtml).toContain('My Company Mailbox')
    expect(empDashHtml).not.toContain('Domains')
  })
})
