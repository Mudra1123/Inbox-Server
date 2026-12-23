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

  const authUpdates = []
  return {
    tables,
    authUpdates,
    db: { from: (t) => new QueryBuilder(t) },
    adminAuth: {
      createUser: async ({ email }) => ({
        data: { user: { id: crypto.randomUUID(), email } },
        error: null,
      }),
      updateUserById: async (id, attrs) => {
        authUpdates.push({ id, ...attrs })
        return {
          data: { user: { id, ...attrs } },
          error: null,
        }
      },
      deleteUser: async (id) => ({
        data: { user: { id } },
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

describe('Admin vs Employee Least-Privilege Permissions & Authentication Security', () => {
  it('enforces admin-only user, audit, sync, and delete controls while keeping employee assigned access', async () => {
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

    // Admin sees company-wide data and admin endpoints; employee sees assigned CRM data only
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer promoted-admin-token')).status).toBe(200)
    expect((await request(app).get('/api/activity-logs').set('Authorization', 'Bearer promoted-admin-token')).status).toBe(200)
    expect((await request(app).get('/api/email-sync-history').set('Authorization', 'Bearer promoted-admin-token')).status).toBe(200)
    expect((await request(app).get('/api/gmail/status').set('Authorization', 'Bearer promoted-admin-token')).status).toBe(200)

    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer ordinary-emp-token')).status).toBe(200)
    expect((await request(app).get('/api/reports/dashboard').set('Authorization', 'Bearer ordinary-emp-token')).status).toBe(200)
    expect((await request(app).get('/api/clients').set('Authorization', 'Bearer ordinary-emp-token')).body.clients.length).toBe(1)
    expect((await request(app).get('/api/projects').set('Authorization', 'Bearer ordinary-emp-token')).body.projects.length).toBe(1)
    expect((await request(app).get('/api/activity-logs').set('Authorization', 'Bearer ordinary-emp-token')).status).toBe(403)
    expect((await request(app).get('/api/email-sync-history').set('Authorization', 'Bearer ordinary-emp-token')).status).toBe(403)
    expect((await request(app).get('/api/gmail/status').set('Authorization', 'Bearer ordinary-emp-token')).status).toBe(403)
    expect((await request(app).get('/api/reports/monthly').set('Authorization', 'Bearer ordinary-emp-token')).status).toBe(403)
    expect((await request(app).get('/api/reports/export?reportType=jan_jun_summary&format=csv').set('Authorization', 'Bearer ordinary-emp-token')).status).toBe(403)

    // Employee cannot create or update user accounts
    const empCreateBlocked = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer ordinary-emp-token')
      .send({ full_name: 'New Hire', email: 'hire@tejaskpai.com', password: 'Password123!' })
    expect(empCreateBlocked.status).toBe(403)

    // Admin validates @tejaskpai.com domain and can create/edit employee accounts
    const rejectedGmailCreate = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer promoted-admin-token')
      .send({ full_name: 'Personal User', email: 'personal@gmail.com', password: 'Password123!' })
    expect(rejectedGmailCreate.status).toBe(400)
    expect(rejectedGmailCreate.body.error).toContain('@tejaskpai.com')

    const adminCreateUser = await request(app)
      .post('/api/users')
      .set('Authorization', 'Bearer promoted-admin-token')
      .send({ full_name: 'New Hire', email: 'hire@tejaskpai.com', password: 'Password123!' })
    expect(adminCreateUser.status).toBe(201)
    expect(adminCreateUser.body.user.role).toBe('employee')
    expect(adminCreateUser.body.user.job_title).toBeNull()
    const newHireId = adminCreateUser.body.user.id

    // Employee cannot edit users; Admin can edit employee details while gmail.com edits are blocked
    expect(
      (await request(app).put(`/api/users/${newHireId}`).set('Authorization', 'Bearer ordinary-emp-token').send({ full_name: 'Blocked' })).status
    ).toBe(403)

    const rejectedGmailEdit = await request(app)
      .put(`/api/users/${newHireId}`)
      .set('Authorization', 'Bearer promoted-admin-token')
      .send({ email: 'hire.personal@gmail.com' })
    expect(rejectedGmailEdit.status).toBe(400)

    const validAdminEdit = await request(app)
      .put(`/api/users/${newHireId}`)
      .set('Authorization', 'Bearer promoted-admin-token')
      .send({
        full_name: 'Updated Hire',
        email: 'updated.hire@tejaskpai.com',
        job_title: 'Senior Coordinator',
      })
    expect(validAdminEdit.status).toBe(200)
    expect(validAdminEdit.body.user.full_name).toBe('Updated Hire')
    expect(validAdminEdit.body.user.email).toBe('updated.hire@tejaskpai.com')
    expect(validAdminEdit.body.user.job_title).toBe('Senior Coordinator')

    // Admin can reset an employee's password without persisting or logging the plaintext password
    const shortPasswordRes = await request(app)
      .put(`/api/users/${newHireId}`)
      .set('Authorization', 'Bearer promoted-admin-token')
      .send({ password: '123' })
    expect(shortPasswordRes.status).toBe(400)

    const validPasswordReset = await request(app)
      .put(`/api/users/${newHireId}`)
      .set('Authorization', 'Bearer promoted-admin-token')
      .send({ password: 'TempResetPassword1!' })
    expect(validPasswordReset.status).toBe(200)
    expect(validPasswordReset.body.user.password).toBeUndefined()
    expect(store.authUpdates.some((u) => u.id === newHireId && u.password === 'TempResetPassword1!')).toBe(true)
    const serializedAudit = JSON.stringify(store.tables.activity_logs)
    expect(serializedAudit).not.toContain('TempResetPassword1!')
    expect(serializedAudit).toContain('password_updated')

    // Only Admin can delete another user's account
    const empDeleteAttempt = await request(app)
      .delete(`/api/users/${newHireId}`)
      .set('Authorization', 'Bearer ordinary-emp-token')
    expect(empDeleteAttempt.status).toBe(403)

    const adminSelfDeleteAttempt = await request(app)
      .delete(`/api/users/${ADMIN_ID}`)
      .set('Authorization', 'Bearer promoted-admin-token')
    expect(adminSelfDeleteAttempt.status).toBe(403)

    // Assigned records trigger clean 409 before Auth deletion with exact blocker list
    const adminAssignedDelete = await request(app)
      .delete(`/api/users/${EMP_ID}`)
      .set('Authorization', 'Bearer promoted-admin-token')
    expect(adminAssignedDelete.status).toBe(409)
    expect(adminAssignedDelete.body.details?.blockers).toContain('assigned clients')
    expect(adminAssignedDelete.body.details?.blockers).toContain('assigned projects')
    expect(adminAssignedDelete.body.details?.safe_alternative).toBe('deactivate')

    // Provisioned internal mailbox blocks deletion to prevent orphaned/silently purged mail data
    store.tables.internal_mailboxes = [
      { id: crypto.randomUUID(), user_id: newHireId, email_address: 'updated.hire@tejaskpai.com', status: 'active' },
    ]
    const mailboxBlockedDelete = await request(app)
      .delete(`/api/users/${newHireId}`)
      .set('Authorization', 'Bearer promoted-admin-token')
    expect(mailboxBlockedDelete.status).toBe(409)
    expect(mailboxBlockedDelete.body.error).toContain('provisioned company mailbox')
    store.tables.internal_mailboxes = []

    // Simulate unapplied Migration 011 (PGRST205 on internal_mailboxes) — deletion must still succeed safely
    const origFrom = store.db.from
    store.db.from = (t) => {
      if (t === 'internal_mailboxes') {
        const qb = origFrom(t)
        qb._exec = async () => ({
          data: null,
          error: { code: 'PGRST205', message: "Could not find the table 'public.internal_mailboxes' in the schema cache" },
        })
        return qb
      }
      return origFrom(t)
    }

    // Admin successfully deletes unassigned account
    const adminDeleteNewHire = await request(app)
      .delete(`/api/users/${newHireId}`)
      .set('Authorization', 'Bearer promoted-admin-token')
    store.db.from = origFrom
    expect(adminDeleteNewHire.status).toBe(200)
    expect(adminDeleteNewHire.body.deleted).toBe(true)

    // Only Admin can match unmatched emails to clients (403 for employee, 200 for admin)
    const empMatchEmail = await request(app)
      .post('/api/emails/eeee1111-eeee-4eee-8eee-eeeeeeeeeee1/match-client')
      .set('Authorization', 'Bearer ordinary-emp-token')
      .send({ client_id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1' })
    expect(empMatchEmail.status).toBe(403)

    const adminMatchEmail = await request(app)
      .post('/api/emails/eeee1111-eeee-4eee-8eee-eeeeeeeeeee1/match-client')
      .set('Authorization', 'Bearer promoted-admin-token')
      .send({ client_id: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1' })
    expect(adminMatchEmail.status).toBe(200)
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
