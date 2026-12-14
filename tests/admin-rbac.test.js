import { describe, expect, it } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createApp } from '../server/app.js'

const ADMIN_ID = 'fc62ebc7-6798-4063-9ec1-6aaa6a633193'
const EMP_ID = '1e2a4a11-76e3-40d9-905e-789a4e3d4631'

function createRbacStore() {
  const tables = {
    users: [
      {
        id: ADMIN_ID,
        email: 'tejaspatel@tejaskpaisoftware.com',
        full_name: 'Mudra Patel',
        role: 'admin',
        job_title: 'Account Specialist',
        avatar_initials: 'MP',
        is_active: true,
      },
      {
        id: EMP_ID,
        email: 'mp.aot39@gmail.com',
        full_name: 'Mudra Patel',
        role: 'employee',
        job_title: 'Account Specialist',
        avatar_initials: 'MP',
        is_active: true,
      },
    ],
    clients: [
      {
        id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        client_code: 'CL-1001',
        name: 'Client One',
        company_name: 'Maple Corp',
        email: 'client1@maple.ca',
        status: 'Active',
        country: 'Canada',
        date_added: '2026-02-01',
        assigned_employee_id: EMP_ID,
      },
    ],
    leads: [],
    projects: [
      {
        id: 'pppp1111-pppp-4ppp-8ppp-ppppppppppp1',
        project_code: 'PRJ-0001',
        name: 'Maple Launch',
        client_id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        assigned_employee_id: EMP_ID,
        created_by: EMP_ID,
        status: 'In Progress',
        progress: 30,
        assigned_date: '2026-02-05',
      },
    ],
    project_updates: [],
    project_email_links: [],
    project_documents: [],
    communication_logs: [],
    follow_ups: [],
    conversations: [],
    emails: [
      {
        id: 'eeee1111-eeee-4eee-8eee-eeeeeeeeeee1',
        conversation_id: null,
        client_id: null,
        gmail_message_id: 'gm-unmatched-1',
        from_email: 'prospect@unknown.ca',
        subject: 'Inquiry',
        sent_at: '2026-03-01T10:00:00Z',
      },
    ],
    email_attachments: [],
    gmail_connections: [],
    email_sync_history: [],
    email_storage_reservations: [],
    activity_logs: [
      {
        id: crypto.randomUUID(),
        actor_id: ADMIN_ID,
        actor_email: 'tejaspatel@tejaskpaisoftware.com',
        action: 'user.promoted_to_admin',
        entity_type: 'user',
        entity_id: ADMIN_ID,
        summary: 'Promoted existing employee tejaspatel@tejaskpaisoftware.com to admin',
        created_at: '2026-12-10T09:00:00Z',
      },
    ],
  }

  class QueryBuilder {
    constructor(table) {
      this.table = table
      this.op = 'select'
      this.filters = []
      this.payload = null
      this.expectSingle = null
      this.limitVal = null
    }
    select() { return this }
    insert(data) { this.op = 'insert'; this.payload = Array.isArray(data) ? data : [data]; return this }
    upsert(data) { this.op = 'upsert'; this.payload = Array.isArray(data) ? data : [data]; return this }
    update(data) { this.op = 'update'; this.payload = data; return this }
    delete() { this.op = 'delete'; return this }
    eq(col, val) { this.filters.push((r) => r[col] === val); return this }
    in(col, vals) { this.filters.push((r) => Array.isArray(vals) && vals.includes(r[col])); return this }
    order() { return this }
    limit(n) { this.limitVal = n; return this }
    single() { this.expectSingle = 'single'; return this }
    maybeSingle() { this.expectSingle = 'maybe'; return this }

    async _exec() {
      const list = tables[this.table] || []
      if (this.op === 'insert' || this.op === 'upsert') {
        const rows = this.payload.map((item) => {
          const existingIdx = this.op === 'upsert' && item.id ? list.findIndex((x) => x.id === item.id) : -1
          if (existingIdx >= 0) {
            Object.assign(list[existingIdx], item)
            return list[existingIdx]
          }
          const row = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item }
          list.push(row)
          return row
        })
        return { data: this.expectSingle ? rows[0] : rows, error: null }
      }
      const matched = list.filter((r) => this.filters.every((f) => f(r)))
      if (this.op === 'update') {
        if (!matched.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        const updated = matched.map((r) => Object.assign(r, this.payload))
        return { data: this.expectSingle ? updated[0] : updated, error: null }
      }
      if (this.op === 'delete') {
        tables[this.table] = list.filter((r) => !matched.includes(r))
        return { data: matched, error: null }
      }
      let rows = [...matched]
      if (this.limitVal !== null) rows = rows.slice(0, this.limitVal)
      if (this.expectSingle === 'single') {
        if (!rows.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: rows[0], error: null }
      }
      if (this.expectSingle === 'maybe') {
        return { data: rows[0] || null, error: null }
      }
      return { data: rows, error: null }
    }

    then(resolve, reject) { return this._exec().then(resolve, reject) }
  }

  return {
    tables,
    db: { from: (t) => new QueryBuilder(t) },
    adminAuth: {
      createUser: async ({ email }) => ({
        data: { user: { id: crypto.randomUUID(), email } },
        error: null,
      }),
    },
    verifyToken: async (token) => {
      if (token === 'promoted-admin-token') return { id: ADMIN_ID, email: 'tejaspatel@tejaskpaisoftware.com' }
      if (token === 'ordinary-emp-token') return { id: EMP_ID, email: 'mp.aot39@gmail.com' }
      return null
    },
  }
}

describe('Unified Workspace User Permissions & Authentication Security', () => {
  it('grants all active authenticated users uniform application permissions while rejecting unauthenticated requests', async () => {
    const store = createRbacStore()
    const app = createApp({
      getDb: () => store.db,
      getAdminAuth: () => store.adminAuth,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // Unauthenticated requests are rejected across protected endpoints
    expect((await request(app).get('/api/activity-logs')).status).toBe(401)
    expect((await request(app).get('/api/gmail/status')).status).toBe(401)
    expect((await request(app).get('/api/clients')).status).toBe(401)

    // Both existing accounts receive identical application feature access
    for (const tok of ['promoted-admin-token', 'ordinary-emp-token']) {
      expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tok}`)).status).toBe(200)
      expect((await request(app).get('/api/reports/dashboard').set('Authorization', `Bearer ${tok}`)).status).toBe(200)
      expect((await request(app).get('/api/clients').set('Authorization', `Bearer ${tok}`)).body.clients.length).toBe(1)
      expect((await request(app).get('/api/projects').set('Authorization', `Bearer ${tok}`)).body.projects.length).toBe(1)
      expect((await request(app).get('/api/activity-logs').set('Authorization', `Bearer ${tok}`)).status).toBe(200)
      expect((await request(app).get('/api/email-sync-history').set('Authorization', `Bearer ${tok}`)).status).toBe(200)
      expect((await request(app).get('/api/gmail/status').set('Authorization', `Bearer ${tok}`)).status).toBe(200)
    }

    const empCreateUser = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer ordinary-emp-token')
      .send({ full_name: 'New Hire', email: 'hire@tejaskpaisoftware.com', password: 'Password123!' })
    expect(empCreateUser.status).toBe(201)
    expect(empCreateUser.body.user.role).toBe('employee')

    const empMatchEmail = await request(app)
      .post('/api/emails/eeee1111-eeee-4eee-8eee-eeeeeeeeeee1/match-client')
      .set('Authorization', 'Bearer ordinary-emp-token')
      .send({ client_id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1' })
    expect(empMatchEmail.status).toBe(200)
  })

  it('verifies Migration 007 SQL defines targeted admin promotion and admin-only activity_logs / email_sync_history RLS', () => {
    const sql007 = fs.readFileSync(
      path.resolve('supabase/migrations/007_admin_audit_and_sync_rls.sql'),
      'utf8'
    )
    expect(sql007).toContain(ADMIN_ID)
    expect(sql007).toContain('tejaspatel@tejaskpaisoftware.com')
    expect(sql007).toContain('DROP POLICY IF EXISTS "Company users can view activity logs" ON public.activity_logs;')
    expect(sql007).toContain('CREATE POLICY "Admins can view activity logs"')
    expect(sql007).toContain('DROP POLICY IF EXISTS "Company users can view email sync history" ON public.email_sync_history;')
    expect(sql007).toContain('CREATE POLICY "Admins can view email sync history"')
    expect(sql007).toContain('USING (public.is_admin_user());')
  })
})
