import { describe, expect, it, beforeAll } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import { createApp } from '../server/app.js'

/**
 * Lightweight relational in-memory Supabase query builder stub so we can
 * exercise every Express route, Zod validator, RBAC guard, aggregation,
 * and CSV/XLSX/PDF exporter end-to-end without requiring live DB credentials.
 */
function createTestStore() {
  const tables = {
    users: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        email: 'admin@northstar.ca',
        full_name: 'Avery Wilson',
        role: 'admin',
        avatar_initials: 'AW',
        is_active: true,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        email: 'employee@northstar.ca',
        full_name: 'Jordan Lee',
        role: 'employee',
        avatar_initials: 'JL',
        is_active: true,
        created_at: '2026-01-02T00:00:00Z',
      },
    ],
    clients: [],
    leads: [],
    conversations: [],
    emails: [],
    email_attachments: [],
    projects: [],
    project_updates: [],
    project_email_links: [],
    communication_logs: [],
    follow_ups: [],
    project_documents: [],
    activity_logs: [],
    email_sync_history: [],
  }

  let seq = 1000
  const storageFiles = new Map()

  const hydrateRow = (table, row) => {
    const copy = { ...row }
    if (table === 'clients') {
      copy.assigned_employee = tables.users.find((u) => u.id === copy.assigned_employee_id) || null
    } else if (table === 'leads') {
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
      copy.project = tables.projects.find((p) => p.id === copy.project_id) || null
      copy.employee = tables.users.find((u) => u.id === copy.employee_id) || null
    } else if (table === 'follow_ups') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
      copy.project = tables.projects.find((p) => p.id === copy.project_id) || null
      copy.assigned_employee = tables.users.find((u) => u.id === copy.assigned_employee_id) || null
    } else if (table === 'project_documents') {
      copy.uploader = tables.users.find((u) => u.id === copy.uploaded_by) || null
    } else if (table === 'activity_logs') {
      copy.actor = tables.users.find((u) => u.id === copy.actor_id) || null
    }
    return copy
  }

  class QueryBuilder {
    constructor(table) {
      this.table = table
      this.op = 'select'
      this.filters = []
      this.orExpr = null
      this.orderField = null
      this.orderAsc = true
      this.limitVal = null
      this.payload = null
      this.expectSingle = null
      this.headOnly = false
    }

    select(_cols = '*', opts = {}) {
      if (opts.head) this.headOnly = true
      return this
    }
    insert(data) {
      this.op = 'insert'
      this.payload = Array.isArray(data) ? data : [data]
      return this
    }
    update(data) {
      this.op = 'update'
      this.payload = data
      return this
    }
    upsert(data) {
      this.op = 'upsert'
      this.payload = Array.isArray(data) ? data : [data]
      return this
    }
    delete() {
      this.op = 'delete'
      return this
    }
    eq(col, val) {
      this.filters.push((r) => r[col] === val)
      return this
    }
    in(col, vals) {
      this.filters.push((r) => vals.includes(r[col]))
      return this
    }
    or(expr) {
      this.orExpr = expr
      return this
    }
    order(col, { ascending = true } = {}) {
      this.orderField = col
      this.orderAsc = ascending
      return this
    }
    limit(n) {
      this.limitVal = n
      return this
    }
    single() {
      this.expectSingle = 'single'
      return this
    }
    maybeSingle() {
      this.expectSingle = 'maybe'
      return this
    }

    _matchesOr(row) {
      if (!this.orExpr) return true
      const clauses = this.orExpr.split(',')
      return clauses.some((clause) => {
        const parts = clause.split('.')
        const col = parts[0]
        const op = parts[1]
        const val = parts.slice(2).join('.')
        if (op === 'ilike') {
          return String(row[col] || '').toLowerCase() === val.toLowerCase()
        }
        if (op === 'eq') {
          return String(row[col]) === val
        }
        return false
      })
    }

    async _exec() {
      const list = tables[this.table]
      if (!list) return { data: null, error: { message: `Unknown table ${this.table}` } }

      if (this.op === 'insert' || this.op === 'upsert') {
        const inserted = []
        for (const item of this.payload) {
          seq += 1
          const row = {
            id: item.id || crypto.randomUUID(),
            created_at: item.created_at || new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...item,
          }
          if (this.table === 'clients' && !row.client_code) row.client_code = `CL-${seq}`
          if (this.table === 'leads' && !row.lead_code) row.lead_code = `LD-${seq}`
          if (this.table === 'projects' && !row.project_code) row.project_code = `PRJ-${seq}`
          list.push(row)
          inserted.push(hydrateRow(this.table, row))
        }
        if (this.expectSingle) return { data: inserted[0], error: null }
        return { data: inserted, error: null }
      }

      const matched = list.filter((r) => this.filters.every((f) => f(r)) && this._matchesOr(r))

      if (this.op === 'update') {
        if (matched.length === 0) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        const updated = matched.map((r) => {
          Object.assign(r, this.payload, { updated_at: new Date().toISOString() })
          return hydrateRow(this.table, r)
        })
        if (this.expectSingle) return { data: updated[0], error: null }
        return { data: updated, error: null }
      }

      if (this.op === 'delete') {
        if (this.table === 'clients') {
          for (const c of matched) {
            if (tables.projects.some((p) => p.client_id === c.id)) {
              return { data: null, error: { code: '23503', message: 'FK restrict' } }
            }
          }
        }
        tables[this.table] = list.filter((r) => !matched.includes(r))
        return { data: matched, error: null }
      }

      let result = matched.map((r) => hydrateRow(this.table, r))
      if (this.orderField) {
        result.sort((a, b) => {
          const av = a[this.orderField] ?? ''
          const bv = b[this.orderField] ?? ''
          return this.orderAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av))
        })
      }
      if (this.limitVal !== null) result = result.slice(0, this.limitVal)
      if (this.headOnly) return { count: result.length, data: null, error: null }
      if (this.expectSingle === 'single') {
        if (result.length === 0) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: result[0], error: null }
      }
      if (this.expectSingle === 'maybe') {
        return { data: result[0] || null, error: null }
      }
      return { data: result, error: null }
    }

    then(resolve, reject) {
      return this._exec().then(resolve, reject)
    }
  }

  const db = {
    from: (table) => new QueryBuilder(table),
  }

  const storage = {
    from: () => ({
      upload: async (path, buf) => {
        storageFiles.set(path, buf)
        return { error: null }
      },
      createSignedUrl: async (path) => ({
        data: { signedUrl: `https://signed.example/${encodeURIComponent(path)}` },
        error: null,
      }),
      remove: async (paths) => {
        for (const p of paths) storageFiles.delete(p)
        return { error: null }
      },
    }),
  }

  const verifyToken = async (token) => {
    if (token === 'admin-token') {
      return { id: '11111111-1111-4111-8111-111111111111', email: 'admin@northstar.ca' }
    }
    if (token === 'employee-token') {
      return { id: '22222222-2222-4222-8222-222222222222', email: 'employee@northstar.ca' }
    }
    return null
  }

  return { db, storage, verifyToken, tables }
}

describe('Phase 2 Company Inbox & CRM Portal API', () => {
  let app
  let createdClientId
  let createdLeadId
  let convertedClientId
  let createdProjectId
  let uploadedDocId
  let createdFollowUpId

  beforeAll(() => {
    const store = createTestStore()
    app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })
  })

  it('rejects unauthenticated access to protected CRM routes', async () => {
    const health = await request(app).get('/api/health')
    expect(health.status).toBe(200)
    expect(health.body.phase).toBe(2)

    const res = await request(app).get('/api/clients')
    expect(res.status).toBe(401)
  })

  it('1 & 2. creates a new Canadian client, prevents duplicate emails, and edits details', async () => {
    const createRes = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer employee-token')
      .send({
        name: 'Sophie Martin',
        company_name: 'Maple & Co. Studio',
        email: 'sophie@mapleco.ca',
        city: 'Toronto',
        phone: '+1 (416) 555-0142',
        date_added: '2026-02-10',
      })
    expect(createRes.status).toBe(201)
    expect(createRes.body.client.country).toBe('Canada')
    createdClientId = createRes.body.client.id

    const dupRes = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer employee-token')
      .send({
        name: 'Sophie Duplicate',
        company_name: 'Maple Duplicate',
        email: 'SOPHIE@mapleco.ca',
      })
    expect(dupRes.status).toBe(409)

    const editRes = await request(app)
      .put(`/api/clients/${createdClientId}`)
      .set('Authorization', 'Bearer employee-token')
      .send({ city: 'Ottawa', internal_notes: 'Updated Canadian headquarters' })
    expect(editRes.status).toBe(200)
    expect(editRes.body.client.city).toBe('Ottawa')
  })

  it('3 & 4. creates a potential lead, updates pipeline status, and converts into active client', async () => {
    const leadRes = await request(app)
      .post('/api/leads')
      .set('Authorization', 'Bearer employee-token')
      .send({
        contact_name: 'Chloe Bouchard',
        company_name: 'St. Lawrence Roasters',
        email: 'chloe@slroasters.ca',
        city: 'Montreal',
        estimated_value: 9500,
        follow_up_date: '2026-06-15',
      })
    expect(leadRes.status).toBe(201)
    expect(leadRes.body.lead.status).toBe('New Lead')
    createdLeadId = leadRes.body.lead.id

    const stageRes = await request(app)
      .put(`/api/leads/${createdLeadId}`)
      .set('Authorization', 'Bearer employee-token')
      .send({ status: 'Negotiation' })
    expect(stageRes.status).toBe(200)
    expect(stageRes.body.lead.status).toBe('Negotiation')

    const convertRes = await request(app)
      .post(`/api/leads/${createdLeadId}/convert`)
      .set('Authorization', 'Bearer employee-token')
    expect(convertRes.status).toBe(200)
    expect(convertRes.body.lead.status).toBe('Converted')
    expect(convertRes.body.client.status).toBe('Active')
    convertedClientId = convertRes.body.client.id
  })

  it('5, 6, 7 & 8. creates project, updates status/progress, records delivery, and uploads document', async () => {
    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', 'Bearer employee-token')
      .send({
        name: 'Maple Brand Portal',
        client_id: createdClientId,
        category: 'Branding',
        assigned_date: '2026-02-15',
        deadline: '2026-06-20',
        priority: 'High',
        amount: 8400,
      })
    expect(projRes.status).toBe(201)
    createdProjectId = projRes.body.project.id

    const updRes = await request(app)
      .post(`/api/projects/${createdProjectId}/updates`)
      .set('Authorization', 'Bearer employee-token')
      .send({
        update_text: 'Completed initial visual identity milestone',
        status_after: 'In Progress',
        progress_percent: 65,
      })
    expect(updRes.status).toBe(201)
    expect(updRes.body.project.progress).toBe(65)

    const delivRes = await request(app)
      .put(`/api/projects/${createdProjectId}`)
      .set('Authorization', 'Bearer employee-token')
      .send({
        status: 'Delivered',
        delivery_date: '2026-05-28',
        final_delivery_link: 'https://deliverables.northstar.ca/maple-portal',
      })
    expect(delivRes.status).toBe(200)
    expect(delivRes.body.project.status).toBe('Delivered')
    expect(delivRes.body.project.progress).toBe(100)

    const uploadRes = await request(app)
      .post(`/api/projects/${createdProjectId}/documents`)
      .set('Authorization', 'Bearer employee-token')
      .attach('file', Buffer.from('%PDF-1.4 sample'), 'brand-guidelines.pdf')
    expect(uploadRes.status).toBe(201)
    uploadedDocId = uploadRes.body.document.id

    const dlRes = await request(app)
      .get(`/api/projects/${createdProjectId}/documents/${uploadedDocId}/download`)
      .set('Authorization', 'Bearer employee-token')
    expect(dlRes.status).toBe(200)
    expect(dlRes.body.signed_url).toContain('brand-guidelines.pdf')
  })

  it('9 & 10. logs communication history and schedules/completes follow-ups', async () => {
    const upcomingDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
    const commRes = await request(app)
      .post('/api/communications')
      .set('Authorization', 'Bearer employee-token')
      .send({
        client_id: createdClientId,
        project_id: createdProjectId,
        communication_type: 'Phone Call',
        subject: 'Delivery walkthrough call',
        description: 'Walked client through final brand kit',
        occurred_at: '2026-05-29T15:00:00Z',
        follow_up_required: true,
        follow_up_date: upcomingDate,
      })
    expect(commRes.status).toBe(201)
    expect(commRes.body.follow_up).toBeTruthy()
    createdFollowUpId = commRes.body.follow_up.id

    const overdueRes = await request(app)
      .post('/api/follow-ups')
      .set('Authorization', 'Bearer employee-token')
      .send({
        client_id: convertedClientId,
        title: 'Send onboarding contract',
        due_date: '2025-01-10',
      })
    expect(overdueRes.status).toBe(201)

    const overdueList = await request(app)
      .get('/api/follow-ups?bucket=overdue')
      .set('Authorization', 'Bearer employee-token')
    expect(overdueList.status).toBe(200)
    expect(overdueList.body.follow_ups.length).toBe(1)

    const upcomingList = await request(app)
      .get('/api/follow-ups?bucket=upcoming')
      .set('Authorization', 'Bearer employee-token')
    expect(upcomingList.status).toBe(200)
    expect(upcomingList.body.follow_ups.length).toBe(1)

    const doneRes = await request(app)
      .put(`/api/follow-ups/${createdFollowUpId}`)
      .set('Authorization', 'Bearer employee-token')
      .send({ status: 'Completed' })
    expect(doneRes.status).toBe(200)
    expect(doneRes.body.follow_up.status).toBe('Completed')
  })

  it('11, 12 & 13. searches clients/projects and verifies live dashboard & monthly reports', async () => {
    const searchClient = await request(app)
      .get('/api/clients?search=maple')
      .set('Authorization', 'Bearer employee-token')
    expect(searchClient.status).toBe(200)
    expect(searchClient.body.clients.length).toBe(1)

    const searchProj = await request(app)
      .get('/api/projects?status=Delivered')
      .set('Authorization', 'Bearer employee-token')
    expect(searchProj.status).toBe(200)
    expect(searchProj.body.projects.length).toBe(1)

    const dash = await request(app)
      .get('/api/reports/dashboard')
      .set('Authorization', 'Bearer employee-token')
    expect(dash.status).toBe(200)
    expect(dash.body.kpis.total_clients).toBe(2)
    expect(dash.body.kpis.completed_projects).toBe(1)
    expect(dash.body.kpis.overdue_follow_ups).toBe(1)

    // Monthly archives & exports are admin-only (403 for employee, 200 for admin)
    expect((await request(app).get('/api/reports/monthly?month=2').set('Authorization', 'Bearer employee-token')).status).toBe(403)

    const febArchive = await request(app)
      .get('/api/reports/monthly?month=2')
      .set('Authorization', 'Bearer admin-token')
    expect(febArchive.status).toBe(200)
    expect(febArchive.body.selected.stats.new_clients).toBe(1)
    expect(febArchive.body.selected.stats.projects_assigned).toBe(1)
  })

  it('14. enforces employee delete restrictions, admin historical delete restrictions, and Phase 3 empty Gmail state', async () => {
    // Employees cannot delete CRM clients (403); historical client with projects returns 409 for admin
    const empDelete = await request(app)
      .delete(`/api/clients/${createdClientId}`)
      .set('Authorization', 'Bearer employee-token')
    expect(empDelete.status).toBe(403)

    const adminRestrictedDelete = await request(app)
      .delete(`/api/clients/${createdClientId}`)
      .set('Authorization', 'Bearer admin-token')
    expect(adminRestrictedDelete.status).toBe(409)

    // Phase 3 readiness: zero fake Gmail messages
    const emailsRes = await request(app)
      .get('/api/emails')
      .set('Authorization', 'Bearer employee-token')
    expect(emailsRes.status).toBe(200)
    expect(emailsRes.body.emails).toEqual([])

    // Client-email matching works without creating duplicates
    const matchRes = await request(app)
      .post('/api/clients/match-email')
      .set('Authorization', 'Bearer employee-token')
      .send({ email: 'SOPHIE@mapleco.ca' })
    expect(matchRes.status).toBe(200)
    expect(matchRes.body.matched).toBe(true)
    expect(matchRes.body.client.id).toBe(createdClientId)
  })

  it('exports reports in CSV, Excel (.xlsx), and PDF (.pdf) for admins and blocks employees', async () => {
    expect((await request(app).get('/api/reports/export?reportType=jan_jun_summary&format=csv').set('Authorization', 'Bearer employee-token')).status).toBe(403)

    const csvRes = await request(app)
      .get('/api/reports/export?reportType=jan_jun_summary&format=csv')
      .set('Authorization', 'Bearer admin-token')
    expect(csvRes.status).toBe(200)
    expect(csvRes.headers['content-type']).toContain('text/csv')

    const xlsxRes = await request(app)
      .get('/api/reports/export?reportType=client_database&format=xlsx')
      .set('Authorization', 'Bearer admin-token')
    expect(xlsxRes.status).toBe(200)
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml.sheet')

    const pdfRes = await request(app)
      .get('/api/reports/export?reportType=project_completion&format=pdf')
      .set('Authorization', 'Bearer admin-token')
    expect(pdfRes.status).toBe(200)
    expect(pdfRes.headers['content-type']).toContain('application/pdf')
  })
})
