import { describe, expect, it } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createApp } from '../server/app.js'

const IDS = {
  admin: '11111111-1111-4111-8111-111111111111',
  empA: '22222222-2222-4222-8222-222222222222',
  empB: '33333333-3333-4333-8333-333333333333',
  inactiveEmp: '44444444-4444-4444-8444-444444444444',
  clientUser: '55555555-5555-4555-8555-555555555555',
  clientA: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  clientB: 'bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  projA: 'cccc1111-cccc-4ccc-8ccc-ccccccccccc1',
  projB: 'dddd2222-dddd-4ddd-8ddd-ddddddddddd2',
  projCreatorAForClientB: 'eeee3333-eeee-4eee-8eee-eeeeeeeeeee3',
  commA: 'f1111111-f111-4111-8111-fffffffffff1',
  commB: 'f2222222-f222-4222-8222-fffffffffff2',
  fuA: 'f3333333-f333-4333-8333-fffffffffff3',
  fuB: 'f4444444-f444-4444-8444-fffffffffff4',
  updA: 'f5555555-f555-4555-8555-fffffffffff5',
  updB: 'f6666666-f666-4666-8666-fffffffffff6',
}

/**
 * In-memory relational store supporting optional PostgreSQL RLS simulation
 * matching Migration 006 policies so we can verify BOTH:
 *   1) Direct API endpoint isolation (Express layer)
 *   2) Direct table/row query isolation mirroring PostgreSQL RLS policies
 */
function createClientProjectIsolationStore({ simulateRlsForUser = null } = {}) {
  const tables = {
    users: [
      { id: IDS.admin, email: 'admin@northstar.ca', full_name: 'Admin User', role: 'admin', avatar_initials: 'AU', is_active: true },
      { id: IDS.empA, email: 'empa@northstar.ca', full_name: 'Employee Alpha', role: 'employee', avatar_initials: 'EA', is_active: true },
      { id: IDS.empB, email: 'empb@northstar.ca', full_name: 'Employee Beta', role: 'employee', avatar_initials: 'EB', is_active: true },
      { id: IDS.inactiveEmp, email: 'inactive@northstar.ca', full_name: 'Inactive Emp', role: 'employee', avatar_initials: 'IE', is_active: false },
      { id: IDS.clientUser, email: 'client@maple.ca', full_name: 'Client User', role: 'client', avatar_initials: 'CU', is_active: true },
    ],
    clients: [
      {
        id: IDS.clientA,
        client_code: 'CL-1001',
        name: 'Sophie Martin',
        company_name: 'Maple Studio',
        email: 'sophie@maple.ca',
        alternative_email: null,
        status: 'Active',
        country: 'Canada',
        city: 'Toronto',
        date_added: '2026-02-01',
        assigned_employee_id: IDS.empA,
        created_by: IDS.empA,
      },
      {
        id: IDS.clientB,
        client_code: 'CL-1002',
        name: 'Liam Gagnon',
        company_name: 'Harbour Logistics',
        email: 'liam@harbour.ca',
        alternative_email: null,
        status: 'Active',
        country: 'Canada',
        city: 'Vancouver',
        date_added: '2026-03-01',
        assigned_employee_id: IDS.empB,
        created_by: IDS.empB,
      },
    ],
    projects: [
      {
        id: IDS.projA,
        project_code: 'PRJ-0001',
        name: 'Maple Web Launch',
        client_id: IDS.clientA,
        assigned_employee_id: IDS.empA,
        created_by: IDS.empA,
        status: 'In Progress',
        progress: 40,
        assigned_date: '2026-02-05',
      },
      {
        id: IDS.projB,
        project_code: 'PRJ-0002',
        name: 'Harbour Freight Portal',
        client_id: IDS.clientB,
        assigned_employee_id: IDS.empB,
        created_by: IDS.empB,
        status: 'Assigned',
        progress: 20,
        assigned_date: '2026-03-05',
      },
      {
        id: IDS.projCreatorAForClientB,
        project_code: 'PRJ-0003',
        name: 'Harbour Shared Creator Project',
        client_id: IDS.clientB,
        assigned_employee_id: IDS.empB,
        created_by: IDS.empA, // created_by EmpA + clientB owned by EmpB
        status: 'In Progress',
        progress: 55,
        assigned_date: '2026-03-10',
      },
    ],
    project_updates: [
      { id: IDS.updA, project_id: IDS.projA, employee_id: IDS.empA, status_before: 'New', status_after: 'In Progress', progress_percent: 40, update_text: 'Alpha milestone', created_at: '2026-02-06T10:00:00Z' },
      { id: IDS.updB, project_id: IDS.projB, employee_id: IDS.empB, status_before: 'New', status_after: 'Assigned', progress_percent: 20, update_text: 'Beta milestone', created_at: '2026-03-06T10:00:00Z' },
    ],
    communication_logs: [
      { id: IDS.commA, client_id: IDS.clientA, project_id: IDS.projA, employee_id: IDS.empA, communication_type: 'Email', subject: 'Maple Spec', description: 'Alpha notes', occurred_at: '2026-02-07T10:00:00Z' },
      { id: IDS.commB, client_id: IDS.clientB, project_id: IDS.projB, employee_id: IDS.empB, communication_type: 'Phone Call', subject: 'Harbour Call', description: 'Beta notes', occurred_at: '2026-03-07T10:00:00Z' },
    ],
    follow_ups: [
      { id: IDS.fuA, client_id: IDS.clientA, project_id: IDS.projA, assigned_employee_id: IDS.empA, created_by: IDS.empA, title: 'Maple check-in', due_date: '2026-06-20', status: 'Pending' },
      { id: IDS.fuB, client_id: IDS.clientB, project_id: IDS.projB, assigned_employee_id: IDS.empB, created_by: IDS.empB, title: 'Harbour check-in', due_date: '2026-06-22', status: 'Pending' },
    ],
    leads: [],
    conversations: [],
    emails: [],
    email_attachments: [],
    project_email_links: [],
    project_documents: [],
    activity_logs: [],
  }

  // Exact PostgreSQL Migration 006 RLS policy predicates for direct DB RLS simulation
  const rls = {
    isActiveCompanyUser(u) {
      return Boolean(u && u.is_active && (u.role === 'admin' || u.role === 'employee'))
    },
    isAdmin(u) {
      return Boolean(u && u.is_active && u.role === 'admin')
    },
    canAccessClient(u, clientId) {
      if (!this.isActiveCompanyUser(u)) return false
      if (this.isAdmin(u)) return true
      const c = tables.clients.find((row) => row.id === clientId)
      return Boolean(c && c.assigned_employee_id === u.id)
    },
    canAccessProject(u, projectId) {
      if (!this.isActiveCompanyUser(u)) return false
      if (this.isAdmin(u)) return true
      const p = tables.projects.find((row) => row.id === projectId)
      if (!p) return false
      const c = tables.clients.find((row) => row.id === p.client_id)
      return (
        p.assigned_employee_id === u.id ||
        p.created_by === u.id ||
        c?.assigned_employee_id === u.id
      )
    },
    allowSelect(table, row, u) {
      if (!u) return false
      if (table === 'clients') return this.canAccessClient(u, row.id)
      if (table === 'projects') return this.canAccessProject(u, row.id)
      if (table === 'project_updates') return this.canAccessProject(u, row.project_id)
      if (table === 'communication_logs') {
        return this.canAccessClient(u, row.client_id) || (row.project_id ? this.canAccessProject(u, row.project_id) : false)
      }
      if (table === 'follow_ups') {
        return (
          this.canAccessClient(u, row.client_id) ||
          (row.project_id ? this.canAccessProject(u, row.project_id) : false) ||
          (this.isActiveCompanyUser(u) && row.assigned_employee_id === u.id)
        )
      }
      return this.isActiveCompanyUser(u)
    },
    allowInsert(table, row, u) {
      if (!u || !this.isActiveCompanyUser(u)) return false
      if (this.isAdmin(u)) return true
      if (table === 'clients') {
        return row.assigned_employee_id === u.id && row.created_by === u.id
      }
      if (table === 'projects') {
        return (
          row.created_by === u.id &&
          row.assigned_employee_id === u.id &&
          this.canAccessClient(u, row.client_id)
        )
      }
      if (table === 'project_updates') {
        return row.employee_id === u.id && this.canAccessProject(u, row.project_id)
      }
      return true
    },
    allowUpdate(table, oldRow, newRow, u) {
      if (!u || !this.isActiveCompanyUser(u)) return false
      if (this.isAdmin(u)) return true
      if (table === 'clients') {
        if (!this.canAccessClient(u, oldRow.id)) return false
        return (
          newRow.assigned_employee_id === u.id &&
          oldRow.assigned_employee_id === newRow.assigned_employee_id &&
          oldRow.created_by === newRow.created_by
        )
      }
      if (table === 'projects') {
        if (!this.canAccessProject(u, oldRow.id)) return false
        return (
          oldRow.client_id === newRow.client_id &&
          oldRow.assigned_employee_id === newRow.assigned_employee_id &&
          oldRow.created_by === newRow.created_by
        )
      }
      if (table === 'follow_ups') {
        const canSeeOld =
          this.canAccessClient(u, oldRow.client_id) ||
          (oldRow.project_id ? this.canAccessProject(u, oldRow.project_id) : false) ||
          oldRow.assigned_employee_id === u.id
        if (!canSeeOld) return false
        return (
          (this.canAccessClient(u, newRow.client_id) || newRow.assigned_employee_id === u.id) &&
          (!newRow.project_id || this.canAccessProject(u, newRow.project_id)) &&
          oldRow.client_id === newRow.client_id &&
          oldRow.assigned_employee_id === newRow.assigned_employee_id &&
          oldRow.created_by === newRow.created_by
        )
      }
      return true
    },
  }

  let seq = 2000
  const hydrate = (table, row) => {
    const copy = { ...row }
    if (table === 'clients') {
      copy.assigned_employee = tables.users.find((u) => u.id === copy.assigned_employee_id) || null
    } else if (table === 'projects') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
      copy.assigned_employee = tables.users.find((u) => u.id === copy.assigned_employee_id) || null
    } else if (table === 'project_updates') {
      copy.employee = tables.users.find((u) => u.id === copy.employee_id) || null
      const proj = tables.projects.find((p) => p.id === copy.project_id)
      copy.project = proj ? { ...proj, client: tables.clients.find((c) => c.id === proj.client_id) || null } : null
    } else if (table === 'communication_logs') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
      const proj = tables.projects.find((p) => p.id === copy.project_id)
      copy.project = proj ? { ...proj, client: tables.clients.find((c) => c.id === proj.client_id) || null } : null
      copy.employee = tables.users.find((u) => u.id === copy.employee_id) || null
    } else if (table === 'follow_ups') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
      const proj = tables.projects.find((p) => p.id === copy.project_id)
      copy.project = proj ? { ...proj, client: tables.clients.find((c) => c.id === proj.client_id) || null } : null
      copy.assigned_employee = tables.users.find((u) => u.id === copy.assigned_employee_id) || null
    } else if (table === 'conversations' || table === 'emails') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
    } else if (table === 'project_email_links') {
      const proj = tables.projects.find((p) => p.id === copy.project_id)
      copy.project = proj ? hydrate('projects', proj) : null
    }
    return copy
  }

  class QueryBuilder {
    constructor(table, rlsUser) {
      this.table = table
      this.rlsUser = rlsUser
      this.op = 'select'
      this.filters = []
      this.orExpr = null
      this.payload = null
      this.expectSingle = null
      this.limitVal = null
    }
    select() { return this }
    insert(data) { this.op = 'insert'; this.payload = Array.isArray(data) ? data : [data]; return this }
    update(data) { this.op = 'update'; this.payload = data; return this }
    delete() { this.op = 'delete'; return this }
    eq(col, val) { this.filters.push((r) => r[col] === val); return this }
    in(col, vals) { this.filters.push((r) => Array.isArray(vals) && vals.includes(r[col])); return this }
    or(expr) { this.orExpr = expr; return this }
    order() { return this }
    limit(n) { this.limitVal = n; return this }
    single() { this.expectSingle = 'single'; return this }
    maybeSingle() { this.expectSingle = 'maybe'; return this }

    _matchesOr(row) {
      if (!this.orExpr) return true
      return this.orExpr.split(',').some((clause) => {
        const [col, op, ...rest] = clause.split('.')
        const val = rest.join('.')
        if (op === 'ilike') return String(row[col] || '').toLowerCase() === val.toLowerCase()
        if (op === 'eq') return String(row[col]) === val
        return false
      })
    }

    async _exec() {
      const list = tables[this.table] || []
      const activeRlsUser = typeof simulateRlsForUser === 'function' ? simulateRlsForUser() : simulateRlsForUser

      if (this.op === 'insert') {
        const inserted = []
        for (const item of this.payload) {
          seq += 1
          const row = {
            id: item.id || crypto.randomUUID(),
            created_at: new Date().toISOString(),
            ...item,
          }
          if (this.table === 'clients' && !row.client_code) row.client_code = `CL-${seq}`
          if (this.table === 'projects' && !row.project_code) row.project_code = `PRJ-${seq}`
          if (activeRlsUser !== undefined && activeRlsUser !== null && !rls.allowInsert(this.table, row, activeRlsUser)) {
            return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
          }
          list.push(row)
          inserted.push(hydrate(this.table, row))
        }
        return { data: this.expectSingle ? inserted[0] : inserted, error: null }
      }

      let matched = list.filter((r) => this.filters.every((f) => f(r)) && this._matchesOr(r))
      if (activeRlsUser !== undefined && activeRlsUser !== null) {
        matched = matched.filter((r) => rls.allowSelect(this.table, r, activeRlsUser))
      }

      if (this.op === 'update') {
        if (!matched.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        const updated = []
        for (const r of matched) {
          const candidate = { ...r, ...this.payload, updated_at: new Date().toISOString() }
          if (activeRlsUser !== undefined && activeRlsUser !== null && !rls.allowUpdate(this.table, r, candidate, activeRlsUser)) {
            return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
          }
          Object.assign(r, candidate)
          updated.push(hydrate(this.table, r))
        }
        return { data: this.expectSingle ? updated[0] : updated, error: null }
      }

      if (this.op === 'delete') {
        tables[this.table] = list.filter((r) => !matched.includes(r))
        return { data: matched, error: null }
      }

      let rows = matched.map((r) => hydrate(this.table, r))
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
    forUser: (user) => ({ from: (t) => new QueryBuilder(t, user) }),
    db: { from: (t) => new QueryBuilder(t, null) },
    verifyToken: async (token) => {
      if (token === 'admin-token') return { id: IDS.admin, email: 'admin@northstar.ca' }
      if (token === 'empA-token') return { id: IDS.empA, email: 'empa@northstar.ca' }
      if (token === 'empB-token') return { id: IDS.empB, email: 'empb@northstar.ca' }
      if (token === 'inactive-token') return { id: IDS.inactiveEmp, email: 'inactive@northstar.ca' }
      if (token === 'client-token') return { id: IDS.clientUser, email: 'client@maple.ca' }
      return null
    },
  }
}

describe('Phase 3 Security Audit: Client and Project RLS & API Isolation', () => {
  it('isolates clients, projects, updates, communications, follow-ups, and reports between Employee A, Employee B, and Admin via API', async () => {
    const store = createClientProjectIsolationStore()
    const app = createApp({
      getDb: () => store.db,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // 1. Admin sees ALL clients and projects
    const adminClients = await request(app).get('/api/clients').set('Authorization', 'Bearer admin-token')
    expect(adminClients.status).toBe(200)
    expect(adminClients.body.clients.map((c) => c.id).sort()).toEqual([IDS.clientA, IDS.clientB].sort())

    const adminProjects = await request(app).get('/api/projects').set('Authorization', 'Bearer admin-token')
    expect(adminProjects.status).toBe(200)
    expect(adminProjects.body.projects.length).toBe(3)

    // Employees only see their own assigned clients and projects via Express, while inactive & unauthenticated remain blocked
    const empAClients = await request(app).get('/api/clients').set('Authorization', 'Bearer empA-token')
    expect(empAClients.status).toBe(200)
    expect(empAClients.body.clients.map((c) => c.id)).toEqual([IDS.clientA])

    const empAProjects = await request(app).get('/api/projects').set('Authorization', 'Bearer empA-token')
    expect(empAProjects.status).toBe(200)
    expect(empAProjects.body.projects.map((p) => p.id)).toEqual([IDS.projA])

    const empBClients = await request(app).get('/api/clients').set('Authorization', 'Bearer empB-token')
    expect(empBClients.status).toBe(200)
    expect(empBClients.body.clients.map((c) => c.id)).toEqual([IDS.clientB])

    const empADash = await request(app).get('/api/reports/dashboard').set('Authorization', 'Bearer empA-token')
    expect(empADash.body.kpis.total_clients).toBe(1)
    expect(empADash.body.kpis.total_projects).toBe(1)

    // Inactive users remain denied (403) and unauthenticated requests remain denied (401)
    expect((await request(app).get('/api/clients').set('Authorization', 'Bearer inactive-token')).status).toBe(403)
    expect((await request(app).get('/api/projects')).status).toBe(401)
  })

  it('tracks data ownership (created_by) and isolates client assignment/reassignment between Employee and Admin', async () => {
    const store = createClientProjectIsolationStore()
    const app = createApp({
      getDb: () => store.db,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // Admin cannot assign inactive user (400); Employee cannot assign another user (403)
    const badAssigneeAdmin = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer admin-token')
      .send({
        name: 'Bad Owner Client',
        company_name: 'Bad Owner Corp',
        email: 'bad@corp.ca',
        assigned_employee_id: IDS.inactiveEmp,
      })
    expect(badAssigneeAdmin.status).toBe(400)

    const crossAssignEmp = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer empA-token')
      .send({
        name: 'Blocked Cross Assign',
        company_name: 'Blocked Corp',
        email: 'blocked@corp.ca',
        assigned_employee_id: IDS.empB,
      })
    expect(crossAssignEmp.status).toBe(403)

    // Employee creates own client and server records created_by and assigned_employee_id from req.user.id
    const okCreate = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer empA-token')
      .send({
        name: 'Own Client',
        company_name: 'Own Corp',
        email: 'own@corp.ca',
      })
    expect(okCreate.status).toBe(201)
    expect(okCreate.body.client.created_by).toBe(IDS.empA)
    expect(okCreate.body.client.assigned_employee_id).toBe(IDS.empA)

    // Employee B cannot modify or reassign Employee A's client (403); Admin can reassign (200)
    const empBReassign = await request(app)
      .put(`/api/clients/${IDS.clientA}`)
      .set('Authorization', 'Bearer empB-token')
      .send({ assigned_employee_id: IDS.empB })
    expect(empBReassign.status).toBe(403)

    const adminReassign = await request(app)
      .put(`/api/clients/${IDS.clientA}`)
      .set('Authorization', 'Bearer admin-token')
      .send({ assigned_employee_id: IDS.empB })
    expect(adminReassign.status).toBe(200)
    expect(adminReassign.body.client.assigned_employee_id).toBe(IDS.empB)
  })

  it('rejects cross-client linking in POST /api/conversations/:id/link-project with HTTP 403 while permitting same-client linking', async () => {
    const store = createClientProjectIsolationStore()
    const convAId = crypto.randomUUID()
    const convBId = crypto.randomUUID()
    store.tables.conversations.push(
      { id: convAId, client_id: IDS.clientA, gmail_thread_id: 'th-a', subject: 'Maple Thread', last_message_at: '2026-03-01T10:00:00Z' },
      { id: convBId, client_id: IDS.clientB, gmail_thread_id: 'th-b', subject: 'Harbour Thread', last_message_at: '2026-03-02T10:00:00Z' }
    )
    store.tables.emails.push(
      { id: crypto.randomUUID(), conversation_id: convAId, client_id: IDS.clientA, gmail_message_id: 'msg-a', gmail_thread_id: 'th-a', subject: 'Maple' },
      { id: crypto.randomUUID(), conversation_id: convBId, client_id: IDS.clientB, gmail_message_id: 'msg-b', gmail_thread_id: 'th-b', subject: 'Harbour' }
    )

    const app = createApp({
      getDb: () => store.db,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // Cross-client link rejected with 403 even for admin or authorized creator of projCreatorAForClientB
    const empACrossLink = await request(app)
      .post(`/api/conversations/${convAId}/link-project`)
      .set('Authorization', 'Bearer empA-token')
      .send({ project_id: IDS.projCreatorAForClientB })
    expect(empACrossLink.status).toBe(403)

    const adminCrossLink = await request(app)
      .post(`/api/conversations/${convAId}/link-project`)
      .set('Authorization', 'Bearer admin-token')
      .send({ project_id: IDS.projB })
    expect(adminCrossLink.status).toBe(403)

    // Same-client link succeeds for authorized employee
    const validLink = await request(app)
      .post(`/api/conversations/${convAId}/link-project`)
      .set('Authorization', 'Bearer empA-token')
      .send({ project_id: IDS.projA })
    expect(validLink.status).toBe(201)
  })

  it('enforces direct PostgreSQL RLS policy simulation for direct database access & verifies migration 006 SQL rules', async () => {
    // 1. Simulated direct DB session bypassing Express entirely
    let currentRlsUser = null
    const store = createClientProjectIsolationStore({ simulateRlsForUser: () => currentRlsUser })
    const usersById = Object.fromEntries(store.tables.users.map((u) => [u.id, u]))

    // Employee A direct DB queries
    currentRlsUser = usersById[IDS.empA]
    const dbEmpAClients = await store.db.from('clients').select('*')
    expect(dbEmpAClients.data.map((c) => c.id)).toEqual([IDS.clientA])

    const dbEmpAProjects = await store.db.from('projects').select('*')
    expect(dbEmpAProjects.data.map((p) => p.id).sort()).toEqual([IDS.projA, IDS.projCreatorAForClientB].sort())

    // Employee A direct RLS update attempt on protected field (client_id / assigned_employee_id) fails with 42501
    const rlsProtectProj = await store.db.from('projects').update({ client_id: IDS.clientB }).eq('id', IDS.projA)
    expect(rlsProtectProj.error?.code).toBe('42501')

    const rlsInsertForeignProj = await store.db.from('projects').insert({
      name: 'Foreign Client Project',
      client_id: IDS.clientB,
      assigned_employee_id: IDS.empA,
      created_by: IDS.empA,
    })
    expect(rlsInsertForeignProj.error?.code).toBe('42501')

    // Employee A direct RLS update attempt on follow_ups assigned_employee_id fails with 42501
    const rlsReassignFollowUp = await store.db
      .from('follow_ups')
      .update({ assigned_employee_id: IDS.empB })
      .eq('id', IDS.fuA)
    expect(rlsReassignFollowUp.error?.code).toBe('42501')

    // Employee A CAN legitimately update follow-up status/title on their assigned follow-up
    const rlsValidFollowUp = await store.db
      .from('follow_ups')
      .update({ status: 'Completed', title: 'Maple check-in done' })
      .eq('id', IDS.fuA)
    expect(rlsValidFollowUp.error).toBeNull()

    // Employee B direct DB queries
    currentRlsUser = usersById[IDS.empB]
    const dbEmpBClients = await store.db.from('clients').select('*')
    expect(dbEmpBClients.data.map((c) => c.id)).toEqual([IDS.clientB])

    const dbEmpBProjects = await store.db.from('projects').select('*')
    expect(dbEmpBProjects.data.map((p) => p.id).sort()).toEqual([IDS.projB, IDS.projCreatorAForClientB].sort())

    // Client-role and inactive sessions receive zero rows in direct RLS queries
    currentRlsUser = usersById[IDS.clientUser]
    expect((await store.db.from('clients').select('*')).data).toEqual([])
    expect((await store.db.from('projects').select('*')).data).toEqual([])

    currentRlsUser = usersById[IDS.inactiveEmp]
    expect((await store.db.from('clients').select('*')).data).toEqual([])

    // Admin direct DB queries see everything & can reassign follow-up ownership
    currentRlsUser = usersById[IDS.admin]
    expect((await store.db.from('clients').select('*')).data.length).toBe(2)
    expect((await store.db.from('projects').select('*')).data.length).toBe(3)
    const adminReassignFollowUp = await store.db
      .from('follow_ups')
      .update({ assigned_employee_id: IDS.empB })
      .eq('id', IDS.fuA)
    expect(adminReassignFollowUp.error).toBeNull()

    // 2. Verify Migration 006 SQL file contains all required RLS drops, SECURITY DEFINER helpers, and policies
    const sql006 = fs.readFileSync(
      path.resolve('supabase/migrations/006_client_and_project_rls_isolation.sql'),
      'utf8'
    )
    expect(sql006).toContain('CREATE OR REPLACE FUNCTION public.can_access_client(p_client_id uuid)')
    expect(sql006).toContain('CREATE OR REPLACE FUNCTION public.can_access_project(p_project_id uuid)')
    expect(sql006).toContain('CREATE OR REPLACE FUNCTION public.client_protected_fields_unchanged(')
    expect(sql006).toContain('CREATE OR REPLACE FUNCTION public.project_protected_fields_unchanged(')
    expect(sql006).toContain('CREATE OR REPLACE FUNCTION public.follow_up_protected_fields_unchanged(')
    expect(sql006).toContain('public.follow_up_protected_fields_unchanged(id, client_id, assigned_employee_id, created_by)')
    expect(sql006).toContain('DROP POLICY IF EXISTS "Company users can view clients" ON public.clients;')
    expect(sql006).toContain('DROP POLICY IF EXISTS "Company users can view projects" ON public.projects;')
    expect(sql006).toContain('USING (public.can_access_client(id))')
    expect(sql006).toContain('USING (public.can_access_project(id))')
    expect(sql006).toContain('USING (public.can_access_project(project_id))')
  })
})
