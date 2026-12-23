import crypto from 'node:crypto'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import {
  getPortalProjectsAndClientsSeedPlan,
  seedPortalProjectsAndClients,
} from '../server/data/portalProjectsAndClientsSeed.js'
import { CLIENT_STATUSES, PROJECT_PRIORITIES, PROJECT_STATUSES } from '../server/utils/validation.js'

function createCrmSeedStore() {
  const adminId = '13c953ba-6634-4579-a4de-622a09aa5c11'
  const employees = [
    { id: '3cab41eb-1226-43d2-a209-18a59fff38c5', email: 'adam@tejaskpai.com', full_name: 'Adam', role: 'employee', job_title: 'HR', avatar_initials: 'AD', is_active: true },
    { id: '56fc5840-9a3c-4dd4-9494-488d46bd4355', email: 'eve@tejaskpai.com', full_name: 'Eve Patel', role: 'employee', job_title: 'Account Specialist', avatar_initials: 'EP', is_active: true },
    { id: '21cb8a96-a492-435e-aeea-d34e21c6f559', email: 'riya.mehta@tejaskpai.com', full_name: 'Riya Mehta', role: 'employee', job_title: 'Client Relationship Manager', avatar_initials: 'RM', is_active: true },
    { id: '0a6246f2-cd9a-4121-a6b4-9d1be6cea711', email: 'kunal.desai@tejaskpai.com', full_name: 'Kunal Desai', role: 'employee', job_title: 'Project Manager', avatar_initials: 'KD', is_active: true },
    { id: 'd87eddba-d424-4581-a96e-e5be8dcdd5bb', email: 'dev.patel@tejaskpai.com', full_name: 'Dev Patel', role: 'employee', job_title: 'Software Developer', avatar_initials: 'DP', is_active: true },
    { id: '7037c4af-1b0c-463e-a546-11d353a8bafb', email: 'nisha.shah@tejaskpai.com', full_name: 'Nisha Shah', role: 'employee', job_title: 'Quality Assurance Engineer', avatar_initials: 'NS', is_active: true },
    { id: 'ffd858e2-4abd-4999-a607-0d93f4bf743a', email: 'aarav.joshi@tejaskpai.com', full_name: 'Aarav Joshi', role: 'employee', job_title: 'Business Analyst', avatar_initials: 'AJ', is_active: true },
    { id: '75247376-f177-4672-ade6-79c93e231c50', email: 'shah.aagam@tejaskpai.com', full_name: 'Shah Aagam', role: 'employee', job_title: 'Project Coordinator', avatar_initials: 'SA', is_active: true },
  ]

  let clientSeq = 1004
  let projectSeq = 1001
  const tables = {
    users: [
      { id: adminId, email: 'admin@tejaskpai.com', full_name: 'Admin', role: 'admin', job_title: 'Admin', avatar_initials: 'AD', is_active: true },
      ...employees,
    ],
    clients: [
      {
        id: '3b9b79f0-1c43-4b67-a472-aa11c60dc4ca',
        client_code: 'CL-1002',
        name: 'Chloe Richard',
        company_name: 'Maple Leaf Inc.',
        email: 'chloe.maple@gmail.com',
        status: 'Interested',
        assigned_employee_id: employees[0].id,
        is_demo: false,
      },
    ],
    projects: [],
    project_updates: [],
    project_documents: [],
    project_email_links: [],
    communication_logs: [],
    follow_ups: [],
    conversations: [],
    emails: [],
  }

  function hydrate(table, row) {
    const out = { ...row }
    if (table === 'clients' && row.assigned_employee_id) {
      out.assigned_employee = tables.users.find((u) => u.id === row.assigned_employee_id) || null
    }
    if (table === 'projects') {
      out.client = tables.clients.find((c) => c.id === row.client_id) || null
      out.assigned_employee = tables.users.find((u) => u.id === row.assigned_employee_id) || null
    }
    return out
  }

  const db = {
    from: (table) => {
      const filters = []
      let limitVal = null
      let mode = 'select'
      let insertRows = null

      const apply = () => {
        let rows = (tables[table] || []).map((r) => hydrate(table, r))
        for (const f of filters) {
          if (f.type === 'eq') rows = rows.filter((r) => r[f.col] === f.val)
          if (f.type === 'in') rows = rows.filter((r) => f.vals.includes(r[f.col]))
        }
        if (limitVal != null) rows = rows.slice(0, limitVal)
        return rows
      }

      const execute = async () => {
        if (mode === 'insert') {
          const list = Array.isArray(insertRows) ? insertRows : [insertRows]
          const created = list.map((item) => {
            const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...item }
            if (table === 'clients' && !row.client_code) row.client_code = `CL-${clientSeq++}`
            if (table === 'projects' && !row.project_code) row.project_code = `PRJ-${projectSeq++}`
            tables[table].push(row)
            return hydrate(table, row)
          })
          return { data: created, error: null }
        }
        return { data: apply(), error: null }
      }

      const qb = {
        select() { return qb },
        insert(rows) {
          mode = 'insert'
          insertRows = rows
          return qb
        },
        eq(col, val) {
          filters.push({ type: 'eq', col, val })
          return qb
        },
        in(col, vals) {
          filters.push({ type: 'in', col, vals })
          return qb
        },
        order() { return qb },
        limit(n) {
          limitVal = n
          return qb
        },
        async maybeSingle() {
          const res = await execute()
          return { data: res.data[0] || null, error: null }
        },
        async single() {
          const res = await execute()
          return res.data[0]
            ? { data: res.data[0], error: null }
            : { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        },
        then(onFulfilled, onRejected) {
          return execute().then(onFulfilled, onRejected)
        },
      }
      return qb
    },
  }

  return { db, tables, adminId, employees }
}

describe('Portal meaningful projects and clients seed', () => {
  it('validates schema enums and never treats Shah Aagam as a client', () => {
    const plan = getPortalProjectsAndClientsSeedPlan()
    expect(plan).toHaveLength(8)
    for (const entry of plan) {
      expect(CLIENT_STATUSES).toContain(entry.client.status)
      expect(entry.client.email).not.toBe('shah.aagam@tejaskpai.com')
      expect(entry.projects.length).toBeGreaterThanOrEqual(1)
      expect(entry.projects.length).toBeLessThanOrEqual(3)
      for (const proj of entry.projects) {
        expect(PROJECT_STATUSES).toContain(proj.status)
        expect(PROJECT_PRIORITIES).toContain(proj.priority)
      }
    }
  })

  it('seeds projects and clients idempotently for all active employees and enforces visibility', async () => {
    const { db, tables, adminId, employees } = createCrmSeedStore()

    const first = await seedPortalProjectsAndClients(db)
    expect(first.employees_covered).toBe(8)
    expect(first.clients_created).toBe(8)
    expect(first.projects_created).toBe(16)
    expect(first.updates_created).toBe(16)
    expect(tables.clients).toHaveLength(9)
    expect(tables.projects).toHaveLength(16)
    expect(tables.project_updates).toHaveLength(16)

    // Repeat run creates zero duplicates
    const second = await seedPortalProjectsAndClients(db)
    expect(second.clients_created).toBe(0)
    expect(second.clients_reused).toBe(8)
    expect(second.projects_created).toBe(0)
    expect(second.projects_reused).toBe(16)
    expect(second.updates_created).toBe(0)

    const devEmployee = employees.find((e) => e.email === 'dev.patel@tejaskpai.com')
    const app = createApp({
      getDb: () => db,
      getSystemDb: () => db,
      verifyToken: async (token) => {
        if (token === 'admin-token') return { id: adminId, email: 'admin@tejaskpai.com' }
        if (token === 'dev-token') return { id: devEmployee.id, email: devEmployee.email }
        throw new Error('Invalid token')
      },
    })

    const adminProjects = await request(app).get('/api/projects').set('Authorization', 'Bearer admin-token')
    expect(adminProjects.status).toBe(200)
    expect(adminProjects.body.projects).toHaveLength(16)

    const devProjects = await request(app).get('/api/projects').set('Authorization', 'Bearer dev-token')
    expect(devProjects.status).toBe(200)
    expect(devProjects.body.projects).toHaveLength(2)
    expect(devProjects.body.projects.every((p) => p.assigned_employee_id === devEmployee.id)).toBe(true)

    const devClients = await request(app).get('/api/clients').set('Authorization', 'Bearer dev-token')
    expect(devClients.status).toBe(200)
    expect(devClients.body.clients).toHaveLength(1)
    expect(devClients.body.clients[0].company_name).toBe('Veridian Energy Analytics')

    // Reports expose full 12 months + all active records without 5/6-row slicing and filter cleanly by adjustable dates
    const adminDash = await request(app).get('/api/reports/dashboard').set('Authorization', 'Bearer admin-token')
    expect(adminDash.status).toBe(200)
    expect(adminDash.body.charts.monthly_email_volume).toHaveLength(12)
    expect(adminDash.body.lists.upcoming_deadlines.length).toBeGreaterThan(5)

    const monthlyAll = await request(app).get('/api/reports/monthly?year=2026&month=all').set('Authorization', 'Bearer admin-token')
    expect(monthlyAll.status).toBe(200)
    expect(monthlyAll.body.months).toHaveLength(12)
    expect(monthlyAll.body.selected.records.projects).toHaveLength(16)
  })
})
