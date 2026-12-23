import { describe, expect, it, beforeAll } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import { createApp } from '../server/app.js'

const IDS = {
  admin: '11111111-1111-4111-8111-111111111111',
  assignedEmp: '22222222-2222-4222-8222-222222222222',
  creatorEmp: '33333333-3333-4333-8333-333333333333',
  clientOwnerEmp: '44444444-4444-4444-8444-444444444444',
  unrelatedEmp: '55555555-5555-4555-8555-555555555555',
  inactiveEmp: '66666666-6666-4666-8666-666666666666',
  clientA: 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  clientB: 'bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
  projectMain: 'ccccccc3-cccc-4ccc-8ccc-ccccccccccc3',
  projectOther: 'ddddddd4-dddd-4ddd-8ddd-ddddddddddd4',
  docMain: 'eeeeeee5-eeee-4eee-8eee-eeeeeeeeeee5',
  docOther: 'fffffff6-ffff-4fff-8fff-fffffffffff6',
}

function createIsolationTestStore() {
  const tables = {
    users: [
      { id: IDS.admin, email: 'admin@northstar.ca', full_name: 'Admin User', role: 'admin', avatar_initials: 'AU', is_active: true },
      { id: IDS.assignedEmp, email: 'assigned@northstar.ca', full_name: 'Assigned Employee', role: 'employee', avatar_initials: 'AE', is_active: true },
      { id: IDS.creatorEmp, email: 'creator@northstar.ca', full_name: 'Creator Employee', role: 'employee', avatar_initials: 'CE', is_active: true },
      { id: IDS.clientOwnerEmp, email: 'clientowner@northstar.ca', full_name: 'Client Owner', role: 'employee', avatar_initials: 'CO', is_active: true },
      { id: IDS.unrelatedEmp, email: 'unrelated@northstar.ca', full_name: 'Unrelated Employee', role: 'employee', avatar_initials: 'UE', is_active: true },
      { id: IDS.inactiveEmp, email: 'inactive@northstar.ca', full_name: 'Inactive Employee', role: 'employee', avatar_initials: 'IE', is_active: false },
    ],
    clients: [
      { id: IDS.clientA, client_code: 'CL-1001', name: 'Sophie Martin', company_name: 'Maple Studio', email: 'sophie@maple.ca', assigned_employee_id: IDS.clientOwnerEmp },
      { id: IDS.clientB, client_code: 'CL-1002', name: 'Ethan Chen', company_name: 'Northline', email: 'ethan@northline.ca', assigned_employee_id: IDS.admin },
    ],
    projects: [
      {
        id: IDS.projectMain,
        project_code: 'PRJ-0001',
        name: 'Maple Brand Portal',
        client_id: IDS.clientA,
        assigned_employee_id: IDS.assignedEmp,
        created_by: IDS.creatorEmp,
        status: 'In Progress',
        progress: 50,
      },
      {
        id: IDS.projectOther,
        project_code: 'PRJ-0002',
        name: 'Northline Audit',
        client_id: IDS.clientB,
        assigned_employee_id: IDS.admin,
        created_by: IDS.admin,
        status: 'Assigned',
        progress: 20,
      },
    ],
    project_documents: [
      {
        id: IDS.docMain,
        project_id: IDS.projectMain,
        uploaded_by: IDS.creatorEmp,
        file_name: 'scope.pdf',
        mime_type: 'application/pdf',
        size_bytes: 1200,
        storage_bucket: 'project-documents',
        storage_path: `${IDS.projectMain}/1700000000-scope.pdf`,
        created_at: '2026-05-01T10:00:00Z',
      },
      {
        id: IDS.docOther,
        project_id: IDS.projectOther,
        uploaded_by: IDS.admin,
        file_name: 'confidential-audit.pdf',
        mime_type: 'application/pdf',
        size_bytes: 2400,
        storage_bucket: 'project-documents',
        storage_path: `${IDS.projectOther}/1700000001-confidential-audit.pdf`,
        created_at: '2026-05-02T10:00:00Z',
      },
    ],
    project_updates: [],
    project_email_links: [],
    communication_logs: [],
    activity_logs: [],
  }

  const uploadedPaths = []

  const hydrate = (table, row) => {
    const copy = { ...row }
    if (table === 'projects') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
      copy.assigned_employee = tables.users.find((u) => u.id === copy.assigned_employee_id) || null
    } else if (table === 'project_documents') {
      copy.uploader = tables.users.find((u) => u.id === copy.uploaded_by) || null
    }
    return copy
  }

  class QueryBuilder {
    constructor(table) {
      this.table = table
      this.op = 'select'
      this.filters = []
      this.payload = null
      this.expectSingle = null
    }
    select() { return this }
    insert(data) {
      this.op = 'insert'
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
    order() { return this }
    single() { this.expectSingle = 'single'; return this }
    maybeSingle() { this.expectSingle = 'maybe'; return this }

    async _exec() {
      const list = tables[this.table] || []
      if (this.op === 'insert') {
        const inserted = this.payload.map((item) => {
          const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...item }
          list.push(row)
          return hydrate(this.table, row)
        })
        return { data: this.expectSingle ? inserted[0] : inserted, error: null }
      }
      const matched = list.filter((r) => this.filters.every((f) => f(r)))
      if (this.op === 'delete') {
        tables[this.table] = list.filter((r) => !matched.includes(r))
        return { data: matched, error: null }
      }
      const rows = matched.map((r) => hydrate(this.table, r))
      if (this.expectSingle === 'single') {
        if (!rows.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: rows[0], error: null }
      }
      if (this.expectSingle === 'maybe') {
        return { data: rows[0] || null, error: null }
      }
      return { data: rows, error: null }
    }

    then(resolve, reject) {
      return this._exec().then(resolve, reject)
    }
  }

  const tokenMap = {
    'admin-token': { id: IDS.admin, email: 'admin@northstar.ca' },
    'assigned-token': { id: IDS.assignedEmp, email: 'assigned@northstar.ca' },
    'creator-token': { id: IDS.creatorEmp, email: 'creator@northstar.ca' },
    'client-owner-token': { id: IDS.clientOwnerEmp, email: 'clientowner@northstar.ca' },
    'unrelated-token': { id: IDS.unrelatedEmp, email: 'unrelated@northstar.ca' },
    'inactive-token': { id: IDS.inactiveEmp, email: 'inactive@northstar.ca' },
  }

  return {
    db: { from: (t) => new QueryBuilder(t) },
    storage: {
      from: () => ({
        upload: async (path) => {
          uploadedPaths.push(path)
          return { error: null }
        },
        createSignedUrl: async (path) => ({
          data: { signedUrl: `https://signed.example/${encodeURIComponent(path)}` },
          error: null,
        }),
        remove: async () => ({ error: null }),
      }),
    },
    verifyToken: async (token) => tokenMap[token] || null,
    uploadedPaths,
    tables,
  }
}

describe('Requirement #8: Project Document Access Isolation', () => {
  let app
  let store

  beforeAll(() => {
    store = createIsolationTestStore()
    app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })
  })

  it('denies unauthenticated and inactive users from accessing or uploading project documents', async () => {
    const unauthList = await request(app).get(`/api/projects/${IDS.projectMain}/documents`)
    expect(unauthList.status).toBe(401)

    const inactiveList = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer inactive-token')
    expect(inactiveList.status).toBe(403)

    const inactiveDownload = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents/${IDS.docMain}/download`)
      .set('Authorization', 'Bearer inactive-token')
    expect(inactiveDownload.status).toBe(403)
  })

  it('allows administrator full access to all project documents (list, upload, download, delete)', async () => {
    const listOther = await request(app)
      .get(`/api/projects/${IDS.projectOther}/documents`)
      .set('Authorization', 'Bearer admin-token')
    expect(listOther.status).toBe(200)
    expect(listOther.body.documents.length).toBe(1)

    const dlMain = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents/${IDS.docMain}/download`)
      .set('Authorization', 'Bearer admin-token')
    expect(dlMain.status).toBe(200)

    const upRes = await request(app)
      .post(`/api/projects/${IDS.projectOther}/documents`)
      .set('Authorization', 'Bearer admin-token')
      .attach('file', Buffer.from('%PDF-admin'), 'admin-brief.pdf')
    expect(upRes.status).toBe(201)
    expect(upRes.body.document.uploaded_by).toBe(IDS.admin)

    const delRes = await request(app)
      .delete(`/api/projects/${IDS.projectOther}/documents/${upRes.body.document.id}`)
      .set('Authorization', 'Bearer admin-token')
    expect(delRes.status).toBe(200)
  })

  it('allows assigned employee access and enforces server-side uploaded_by', async () => {
    const listRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer assigned-token')
    expect(listRes.status).toBe(200)
    expect(listRes.body.documents.some((d) => d.id === IDS.docMain)).toBe(true)

    const dlRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents/${IDS.docMain}/download`)
      .set('Authorization', 'Bearer assigned-token')
    expect(dlRes.status).toBe(200)

    // Server binds uploaded_by to authenticated req.user.id (ignoring spoofed body field)
    const upRes = await request(app)
      .post(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer assigned-token')
      .field('uploaded_by', IDS.admin)
      .attach('file', Buffer.from('%PDF-assigned'), 'assigned-upload.pdf')
    expect(upRes.status).toBe(201)
    expect(upRes.body.document.uploaded_by).toBe(IDS.assignedEmp)
    expect(upRes.body.document.storage_path.startsWith(`${IDS.projectMain}/`)).toBe(true)

    // Employees cannot delete project documents (403); Admins can delete (200)
    const empDelRes = await request(app)
      .delete(`/api/projects/${IDS.projectMain}/documents/${upRes.body.document.id}`)
      .set('Authorization', 'Bearer assigned-token')
    expect(empDelRes.status).toBe(403)

    const adminDelRes = await request(app)
      .delete(`/api/projects/${IDS.projectMain}/documents/${upRes.body.document.id}`)
      .set('Authorization', 'Bearer admin-token')
    expect(adminDelRes.status).toBe(200)
  })

  it('blocks project creator access to documents once project and client are assigned to another employee', async () => {
    const listRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer creator-token')
    expect(listRes.status).toBe(403)

    const dlRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents/${IDS.docMain}/download`)
      .set('Authorization', 'Bearer creator-token')
    expect(dlRes.status).toBe(403)

    const upRes = await request(app)
      .post(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer creator-token')
      .attach('file', Buffer.from('%PDF-creator'), 'creator-note.pdf')
    expect(upRes.status).toBe(403)
  })

  it('allows client-assigned employee access to documents for that client project', async () => {
    const listRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer client-owner-token')
    expect(listRes.status).toBe(200)

    const dlRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents/${IDS.docMain}/download`)
      .set('Authorization', 'Bearer client-owner-token')
    expect(dlRes.status).toBe(200)

    const upRes = await request(app)
      .post(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer client-owner-token')
      .attach('file', Buffer.from('%PDF-clientowner'), 'client-brief.pdf')
    expect(upRes.status).toBe(201)
    expect(upRes.body.document.uploaded_by).toBe(IDS.clientOwnerEmp)
  })

  it('blocks unrelated employees from another employee project documents while rejecting unauthenticated access', async () => {
    const detailRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}`)
      .set('Authorization', 'Bearer unrelated-token')
    expect(detailRes.status).toBe(403)

    const listRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents`)
      .set('Authorization', 'Bearer unrelated-token')
    expect(listRes.status).toBe(403)

    const dlRes = await request(app)
      .get(`/api/projects/${IDS.projectMain}/documents/${IDS.docMain}/download`)
      .set('Authorization', 'Bearer unrelated-token')
    expect(dlRes.status).toBe(403)

    // Unauthenticated access still blocked with 401
    expect((await request(app).get(`/api/projects/${IDS.projectMain}/documents`)).status).toBe(401)
  })
})
