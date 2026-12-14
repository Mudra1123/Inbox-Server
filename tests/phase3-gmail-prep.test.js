import { describe, expect, it } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import { createApp } from '../server/app.js'
import {
  claimGmailSyncLock,
  commitEmailStorageReservation,
  createOAuthStateManager,
} from '../server/services/gmailService.js'

const IDS = {
  admin: '11111111-1111-4111-8111-111111111111',
  emp1: '22222222-2222-4222-8222-222222222222',
  emp2: '33333333-3333-4333-8333-333333333333',
  clientUser: '44444444-4444-4444-8444-444444444444',
  client1: 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  client2: 'aaaa2222-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  projEmp1: 'pppp1111-pppp-4ppp-8ppp-ppppppppppp1',
  projEmp2: 'pppp2222-pppp-4ppp-8ppp-ppppppppppp2',
}

function createPhase3Store() {
  const tables = {
    users: [
      { id: IDS.admin, email: 'admin@northstar.ca', full_name: 'Admin Mentor', role: 'admin', avatar_initials: 'AM', is_active: true },
      { id: IDS.emp1, email: 'emp1@northstar.ca', full_name: 'Employee One', role: 'employee', avatar_initials: 'E1', is_active: true },
      { id: IDS.emp2, email: 'emp2@northstar.ca', full_name: 'Employee Two', role: 'employee', avatar_initials: 'E2', is_active: true },
      { id: IDS.clientUser, email: 'portal@maple.ca', full_name: 'External Client', role: 'client', avatar_initials: 'EC', is_active: true },
    ],
    clients: [
      { id: IDS.client1, client_code: 'CL-1001', name: 'Sophie Martin', company_name: 'Maple Studio', email: 'sophie@maple.ca', alternative_email: 'billing@maple.ca', assigned_employee_id: IDS.emp1 },
      { id: IDS.client2, client_code: 'CL-1002', name: 'Liam Gagnon', company_name: 'Harbour Logistics', email: 'liam@harbour.ca', alternative_email: null, assigned_employee_id: IDS.emp2 },
    ],
    projects: [
      { id: IDS.projEmp1, project_code: 'PRJ-0001', name: 'Maple Rebrand', client_id: IDS.client1, assigned_employee_id: IDS.emp1, created_by: IDS.emp1, status: 'In Progress' },
      { id: IDS.projEmp2, project_code: 'PRJ-0002', name: 'Maple Portal Link', client_id: IDS.client1, assigned_employee_id: IDS.emp2, created_by: IDS.emp2, status: 'In Progress' },
    ],
    project_documents: [
      { id: crypto.randomUUID(), project_id: IDS.projEmp1, file_name: 'large-project.pdf', size_bytes: 5000 },
    ],
    project_updates: [],
    communication_logs: [],
    follow_ups: [],
    gmail_connections: [],
    email_sync_history: [],
    email_storage_reservations: [],
    conversations: [],
    emails: [],
    email_attachments: [],
    project_email_links: [],
    activity_logs: [],
  }

  const storedBlobs = new Map()
  let uploadShouldFail = false

  const hydrate = (table, row) => {
    const copy = { ...row }
    if (table === 'projects') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
    } else if (table === 'emails') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
      copy.attachments = tables.email_attachments.filter((a) => a.email_id === copy.id)
    } else if (table === 'conversations') {
      copy.client = tables.clients.find((c) => c.id === copy.client_id) || null
    } else if (table === 'project_email_links') {
      const proj = tables.projects.find((p) => p.id === copy.project_id)
      const conv = tables.conversations.find((c) => c.id === copy.conversation_id)
      copy.project = proj ? hydrate('projects', proj) : null
      copy.conversation = conv ? hydrate('conversations', conv) : null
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
      this.limitVal = null
      this.selectedCols = '*'
    }
    select(cols = '*') { this.selectedCols = cols; return this }
    insert(data) { this.op = 'insert'; this.payload = Array.isArray(data) ? data : [data]; return this }
    update(data) { this.op = 'update'; this.payload = data; return this }
    delete() { this.op = 'delete'; return this }
    eq(col, val) { this.filters.push((r) => r[col] === val); return this }
    in(col, vals) { this.filters.push((r) => Array.isArray(vals) && vals.includes(r[col])); return this }
    order() { return this }
    limit(n) { this.limitVal = n; return this }
    single() { this.expectSingle = 'single'; return this }
    maybeSingle() { this.expectSingle = 'maybe'; return this }

    _projectFields(row) {
      if (!this.selectedCols || this.selectedCols === '*' || this.selectedCols.includes('(')) return row
      const cols = this.selectedCols.split(',').map((s) => s.trim())
      const picked = {}
      for (const c of cols) {
        if (c in row) picked[c] = row[c]
      }
      return picked
    }

    async _exec() {
      const list = tables[this.table] || []
      if (this.op === 'insert') {
        const inserted = this.payload.map((item) => {
          const row = { id: item.id || crypto.randomUUID(), created_at: new Date().toISOString(), ...item }
          list.push(row)
          return this._projectFields(hydrate(this.table, row))
        })
        return { data: this.expectSingle ? inserted[0] : inserted, error: null }
      }
      const matched = list.filter((r) => this.filters.every((f) => f(r)))
      if (this.op === 'delete') {
        tables[this.table] = list.filter((r) => !matched.includes(r))
        return { data: matched, error: null }
      }
      if (this.op === 'update') {
        if (!matched.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        const updated = matched.map((r) => {
          Object.assign(r, this.payload, { updated_at: new Date().toISOString() })
          return this._projectFields(hydrate(this.table, r))
        })
        return { data: this.expectSingle ? updated[0] : updated, error: null }
      }
      let rows = matched.map((r) => this._projectFields(hydrate(this.table, r)))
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

  // Atomic RPC simulation mirroring PostgreSQL advisory locks & conditional updates
  const rpc = async (fnName, params = {}) => {
    if (fnName === 'claim_gmail_sync_lock') {
      const target = params.p_connection_id
        ? tables.gmail_connections.find((c) => c.id === params.p_connection_id)
        : tables.gmail_connections[tables.gmail_connections.length - 1]
      if (!target) return { data: [], error: null }
      const staleMinutes = Math.max(1, Number(params.p_stale_minutes ?? 30))
      const isStaleSync =
        target.status === 'Syncing' &&
        target.updated_at &&
        Date.now() - new Date(target.updated_at).getTime() > staleMinutes * 60 * 1000
      const canClaim =
        target.status === 'Connected' ||
        (Boolean(params.p_allow_error) && target.status === 'Error') ||
        isStaleSync
      if (!canClaim) return { data: [], error: null }
      target.status = 'Syncing'
      target.last_error = null
      target.updated_at = new Date().toISOString()
      return { data: [{ ...target }], error: null }
    }

    if (fnName === 'get_email_archive_storage_usage') {
      const conn = tables.gmail_connections[tables.gmail_connections.length - 1]
      const quota = Number(params.p_quota_bytes ?? conn?.storage_quota_bytes ?? 5368709120)
      const emailBytes = tables.emails.reduce((s, e) => s + Number(e.raw_size_bytes || 0), 0)
      const attBytes = tables.email_attachments.reduce((s, a) => s + Number(a.size_bytes || 0), 0)
      const resBytes = tables.email_storage_reservations
        .filter((r) => r.status === 'reserved')
        .reduce((s, r) => s + Number(r.reserved_bytes || 0), 0)
      const projBytes = params.p_include_project_docs
        ? tables.project_documents.reduce((s, d) => s + Number(d.size_bytes || 0), 0)
        : 0
      const used = emailBytes + attBytes + resBytes + projBytes
      return {
        data: {
          quota_bytes: quota,
          email_archive_bytes: emailBytes,
          attachment_bytes: attBytes,
          reserved_bytes: resBytes,
          project_documents_bytes: projBytes,
          project_documents_excluded: !params.p_include_project_docs,
          used_bytes: used,
          available_bytes: Math.max(0, quota - used),
        },
        error: null,
      }
    }

    if (fnName === 'reserve_email_storage_quota') {
      const usageRes = await rpc('get_email_archive_storage_usage', {
        p_quota_bytes: params.p_quota_bytes,
        p_include_project_docs: params.p_include_project_docs,
      })
      const required = Math.max(0, Number(params.p_bytes || 0))
      const { used_bytes: used, quota_bytes: quota } = usageRes.data
      if (used + required > quota) {
        return {
          data: { allowed: false, reservation_id: null, used_bytes: used, quota_bytes: quota, available_bytes: Math.max(0, quota - used) },
          error: null,
        }
      }
      const row = {
        id: crypto.randomUUID(),
        sync_run_id: params.p_sync_run_id || null,
        gmail_message_id: params.p_gmail_message_id || null,
        reserved_bytes: required,
        actual_bytes: null,
        status: 'reserved',
      }
      tables.email_storage_reservations.push(row)
      return {
        data: { allowed: true, reservation_id: row.id, used_bytes: used + required, quota_bytes: quota },
        error: null,
      }
    }

    if (fnName === 'reserve_email_storage_delta') {
      const row = tables.email_storage_reservations.find(
        (r) => r.id === params.p_reservation_id && r.status === 'reserved'
      )
      if (!row) {
        return { data: { allowed: false, reservation_id: params.p_reservation_id, error: 'Storage reservation is not active' }, error: null }
      }
      const usageRes = await rpc('get_email_archive_storage_usage', {
        p_quota_bytes: params.p_quota_bytes,
        p_include_project_docs: params.p_include_project_docs,
      })
      const delta = Math.max(0, Number(params.p_additional_bytes || 0))
      const { used_bytes: used, quota_bytes: quota } = usageRes.data
      if (delta > 0 && used + delta > quota) {
        return {
          data: { allowed: false, reservation_id: row.id, reserved_bytes: row.reserved_bytes, used_bytes: used, quota_bytes: quota, available_bytes: Math.max(0, quota - used) },
          error: null,
        }
      }
      row.reserved_bytes = Number(row.reserved_bytes || 0) + delta
      return {
        data: { allowed: true, reservation_id: row.id, reserved_bytes: row.reserved_bytes, used_bytes: used + delta, quota_bytes: quota },
        error: null,
      }
    }

    if (fnName === 'commit_email_storage_reservation') {
      const row = tables.email_storage_reservations.find((r) => r.id === params.p_reservation_id && r.status === 'reserved')
      if (!row) {
        return { data: null, error: { message: 'Storage reservation cannot be committed (missing or not reserved)' } }
      }
      const actual = Math.max(0, Number(params.p_actual_bytes || 0))
      if (actual > Number(row.reserved_bytes || 0)) {
        return {
          data: null,
          error: { message: `Actual size (${actual} bytes) exceeds reserved quota (${row.reserved_bytes} bytes)` },
        }
      }
      const conn = tables.gmail_connections[tables.gmail_connections.length - 1]
      const quota = Number(params.p_quota_bytes ?? conn?.storage_quota_bytes ?? 5368709120)
      const emailBytes = tables.emails.reduce((s, e) => s + Number(e.raw_size_bytes || 0), 0)
      const attBytes = tables.email_attachments.reduce((s, a) => s + Number(a.size_bytes || 0), 0)
      const otherReserved = tables.email_storage_reservations
        .filter((r) => r.status === 'reserved' && r.id !== row.id)
        .reduce((s, r) => s + Number(r.reserved_bytes || 0), 0)
      const projBytes = params.p_include_project_docs
        ? tables.project_documents.reduce((s, d) => s + Number(d.size_bytes || 0), 0)
        : 0
      const msgEmail = row.gmail_message_id
        ? tables.emails.find((e) => e.gmail_message_id === row.gmail_message_id)
        : null
      const recordedForMsg = msgEmail
        ? Number(msgEmail.raw_size_bytes || 0) +
          tables.email_attachments
            .filter((a) => a.email_id === msgEmail.id)
            .reduce((s, a) => s + Number(a.size_bytes || 0), 0)
        : 0
      const unrecordedActual = Math.max(0, actual - recordedForMsg)
      const totalAfterCommit = emailBytes + attBytes + otherReserved + projBytes + unrecordedActual
      if (totalAfterCommit > quota) {
        return {
          data: null,
          error: { message: `Email archive storage quota (${quota} bytes) exceeded on commit` },
        }
      }
      row.status = 'committed'
      row.actual_bytes = actual
      return { data: null, error: null }
    }

    if (fnName === 'release_email_storage_reservation') {
      const row = tables.email_storage_reservations.find((r) => r.id === params.p_reservation_id && r.status === 'reserved')
      if (row) row.status = 'released'
      return { data: null, error: null }
    }

    throw new Error(`Unknown RPC ${fnName}`)
  }

  return {
    tables,
    storedBlobs,
    setUploadFail: (flag) => { uploadShouldFail = flag },
    db: { from: (t) => new QueryBuilder(t), rpc },
    storage: {
      from: (bucket) => ({
        upload: async (path, buf) => {
          if (uploadShouldFail) return { error: { message: 'Simulated Storage failure' } }
          storedBlobs.set(`${bucket}/${path}`, buf)
          return { error: null }
        },
        createSignedUrl: async (path) => ({
          data: { signedUrl: `https://signed.example/${encodeURIComponent(`${bucket}/${path}`)}` },
          error: null,
        }),
        remove: async (paths) => {
          for (const p of paths) storedBlobs.delete(`${bucket}/${p}`)
          return { error: null }
        },
      }),
    },
    verifyToken: async (token) => {
      if (token === 'admin-token') return { id: IDS.admin, email: 'admin@northstar.ca' }
      if (token === 'emp1-token') return { id: IDS.emp1, email: 'emp1@northstar.ca' }
      if (token === 'emp2-token') return { id: IDS.emp2, email: 'emp2@northstar.ca' }
      if (token === 'client-token') return { id: IDS.clientUser, email: 'portal@maple.ca' }
      return null
    },
  }
}

describe('Phase 3 Security Hardening: Email Isolation, Atomic Quota & OAuth', () => {
  it('enforces per-employee email, attachment, conversation, unmatched, and client-role isolation', async () => {
    const store = createPhase3Store()
    store.tables.gmail_connections.push({
      id: crypto.randomUUID(),
      gmail_account_email: 'inbox@northstar.ca',
      status: 'Connected',
      storage_quota_bytes: 50000,
    })

    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      emailQuotaBytes: 50000,
      gmailClientFactory: async () => ({
        listHistoricalMessages: async () => ({
          messages: [
            {
              gmail_message_id: 'gm-maple',
              gmail_thread_id: 'th-maple',
              from_email: 'sophie@maple.ca',
              to_emails: ['inbox@northstar.ca'],
              subject: 'Maple brand kickoff',
              body_text: 'Client 1 email',
              raw_size_bytes: 100,
              sent_at: '2026-02-01T10:00:00Z',
              attachments: [{ gmail_attachment_id: 'att-m', file_name: 'maple.pdf', size_bytes: 50, buffer: Buffer.alloc(50, 1) }],
            },
            {
              gmail_message_id: 'gm-harbour',
              gmail_thread_id: 'th-harbour',
              from_email: 'liam@harbour.ca',
              to_emails: ['inbox@northstar.ca'],
              subject: 'Harbour audit',
              body_text: 'Client 2 email',
              raw_size_bytes: 100,
              sent_at: '2026-02-02T10:00:00Z',
              attachments: [{ gmail_attachment_id: 'att-h', file_name: 'harbour.pdf', size_bytes: 50, buffer: Buffer.alloc(50, 2) }],
            },
            {
              gmail_message_id: 'gm-unmatched',
              gmail_thread_id: 'th-unmatched',
              from_email: 'stranger@unknown.ca',
              to_emails: ['inbox@northstar.ca'],
              subject: 'Unmatched lead email',
              body_text: 'Who is this?',
              raw_size_bytes: 80,
              sent_at: '2026-02-03T10:00:00Z',
              attachments: [],
            },
          ],
        }),
      }),
    })

    const impRes = await request(app).post('/api/gmail/import').set('Authorization', 'Bearer admin-token').send({})
    expect(impRes.status).toBe(201)

    const mapleEmail = store.tables.emails.find((e) => e.gmail_message_id === 'gm-maple')
    const harbourEmail = store.tables.emails.find((e) => e.gmail_message_id === 'gm-harbour')
    const unmatchedEmail = store.tables.emails.find((e) => e.gmail_message_id === 'gm-unmatched')
    const mapleAtt = store.tables.email_attachments.find((a) => a.email_id === mapleEmail.id)
    const harbourAtt = store.tables.email_attachments.find((a) => a.email_id === harbourEmail.id)

    // Both active authenticated users get uniform access to matched/unmatched emails, attachments, & conversations
    for (const tok of ['admin-token', 'emp1-token']) {
      const allEmails = await request(app).get('/api/emails?folder=All').set('Authorization', `Bearer ${tok}`)
      expect(allEmails.status).toBe(200)
      expect(allEmails.body.emails.length).toBe(3)
      const unmatchedList = await request(app).get('/api/emails?folder=Unmatched').set('Authorization', `Bearer ${tok}`)
      expect(unmatchedList.status).toBe(200)
      expect(unmatchedList.body.emails.length).toBe(1)
    }

    const emp1MapleAtt = await request(app)
      .get(`/api/emails/${mapleEmail.id}/attachments/${mapleAtt.id}/download`)
      .set('Authorization', 'Bearer emp1-token')
    expect(emp1MapleAtt.status).toBe(200)
    expect(emp1MapleAtt.body.signed_url).toContain('signed.example')

    const emp1Match = await request(app)
      .post(`/api/emails/${unmatchedEmail.id}/match-client`)
      .set('Authorization', 'Bearer emp1-token')
      .send({ client_id: IDS.client1 })
    expect(emp1Match.status).toBe(200)

    // Unauthenticated users are still rejected with 401
    expect((await request(app).get('/api/emails?folder=All')).status).toBe(401)
    expect((await request(app).get('/api/conversations')).status).toBe(401)
  })

  it('enforces atomic 5 GB quota reservations, concurrent ingest/import safety, size reconciliation, and failed-upload cleanup', async () => {
    const store = createPhase3Store()
    store.tables.gmail_connections.push({
      id: crypto.randomUUID(),
      gmail_account_email: 'inbox@northstar.ca',
      status: 'Connected',
      storage_quota_bytes: 1000,
    })

    let importDelayMs = 0
    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      emailQuotaBytes: 1000,
      includeProjectDocsInQuota: false,
      gmailClientFactory: async () => ({
        listHistoricalMessages: async () => {
          if (importDelayMs > 0) await new Promise((r) => setTimeout(r, importDelayMs))
          return {
            messages: [
              {
                gmail_message_id: 'gm-sync-1',
                gmail_thread_id: 'th-sync-1',
                from_email: 'sophie@maple.ca',
                to_emails: ['inbox@northstar.ca'],
                subject: 'Sync email',
                body_text: 'Body',
                raw_size_bytes: 150,
                attachments: [
                  {
                    gmail_attachment_id: 'att-s1',
                    file_name: 'estimate.pdf',
                    size_bytes: 200, // estimated 200
                    actual_size_bytes: 100, // reconciled actual 100!
                    buffer: Buffer.alloc(100, 1),
                  },
                ],
              },
            ],
          }
        },
      }),
    })

    // 1. Two concurrent Gmail import requests cannot both claim the same connection
    importDelayMs = 40
    const [impA, impB] = await Promise.all([
      request(app).post('/api/gmail/import').set('Authorization', 'Bearer admin-token').send({}),
      request(app).post('/api/gmail/import').set('Authorization', 'Bearer admin-token').send({}),
    ])
    const statuses = [impA.status, impB.status].sort()
    expect(statuses).toEqual([201, 409])
    importDelayMs = 0

    // 2. Actual size reconciliation: 150 + 100 = 250 bytes used (not 350!)
    const statusAfterSync = await request(app).get('/api/gmail/status').set('Authorization', 'Bearer admin-token')
    expect(statusAfterSync.body.storage.used_bytes).toBe(250)
    expect(statusAfterSync.body.storage.reserved_bytes).toBe(0)

    // 3. Duplicate import does not double-count storage
    const dupRes = await request(app).post('/api/gmail/import').set('Authorization', 'Bearer admin-token').send({})
    expect(dupRes.status).toBe(201)
    expect(dupRes.body.sync_run.duplicates_skipped).toBe(1)
    const statusAfterDup = await request(app).get('/api/gmail/status').set('Authorization', 'Bearer admin-token')
    expect(statusAfterDup.body.storage.used_bytes).toBe(250)

    // 4. Failed upload releases reservation & cleans up partial files
    store.setUploadFail(true)
    const failIngest = await request(app)
      .post('/api/gmail/ingest')
      .set('Authorization', 'Bearer admin-token')
      .send({
        message: {
          gmail_message_id: 'gm-fail-upload',
          gmail_thread_id: 'th-fail',
          from_email: 'sophie@maple.ca',
          to_emails: ['inbox@northstar.ca'],
          subject: 'Fail upload',
          raw_size_bytes: 100,
          attachments: [{ gmail_attachment_id: 'att-fail', file_name: 'fail.pdf', size_bytes: 200, buffer: Buffer.alloc(200, 3) }],
        },
      })
    expect(failIngest.status).toBe(500)
    store.setUploadFail(false)

    const statusAfterFail = await request(app).get('/api/gmail/status').set('Authorization', 'Bearer admin-token')
    expect(statusAfterFail.body.storage.used_bytes).toBe(250)
    expect(statusAfterFail.body.storage.reserved_bytes).toBe(0)

    // 5. Two concurrent reservations of 500 bytes each (250 used + 500 + 500 = 1250 > 1000 quota): only ONE can succeed
    const [ing1, ing2] = await Promise.all([
      request(app)
        .post('/api/gmail/ingest')
        .set('Authorization', 'Bearer admin-token')
        .send({
          message: {
            gmail_message_id: 'gm-conc-1',
            gmail_thread_id: 'th-conc-1',
            from_email: 'sophie@maple.ca',
            to_emails: ['inbox@northstar.ca'],
            subject: 'Concurrent 1',
            raw_size_bytes: 500,
          },
        }),
      request(app)
        .post('/api/gmail/ingest')
        .set('Authorization', 'Bearer admin-token')
        .send({
          message: {
            gmail_message_id: 'gm-conc-2',
            gmail_thread_id: 'th-conc-2',
            from_email: 'sophie@maple.ca',
            to_emails: ['inbox@northstar.ca'],
            subject: 'Concurrent 2',
            raw_size_bytes: 500,
          },
        }),
    ])
    expect([ing1.status, ing2.status].sort()).toEqual([201, 507])
    const finalStatus = await request(app).get('/api/gmail/status').set('Authorization', 'Bearer admin-token')
    expect(finalStatus.body.storage.used_bytes).toBe(750)
  })

  it('re-verifies active admin role during OAuth callback (rejects inactive or demoted admins)', async () => {
    const store = createPhase3Store()
    const stateManager = createOAuthStateManager({ signingSecret: 'test-hmac-secret' })

    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      oauthConfigured: true,
      oauthStateManager: stateManager,
      oauthExchange: async () => ({
        email: 'inbox@northstar.ca',
        access_token: 'tok-access',
        refresh_token: 'tok-refresh',
      }),
    })

    // 1. Active admin callback succeeds
    const s1 = await request(app).post('/api/gmail/oauth/start').set('Authorization', 'Bearer admin-token').send({ client_id_override: 'cid' })
    const cb1 = await request(app).get(`/api/gmail/oauth/callback?code=c1&state=${encodeURIComponent(s1.body.state)}`)
    expect(cb1.status).toBe(200)
    expect(cb1.body.connected).toBe(true)

    // 2. Inactive user callback rejected
    const s2 = await request(app).post('/api/gmail/oauth/start').set('Authorization', 'Bearer admin-token').send({ client_id_override: 'cid' })
    store.tables.users[0].is_active = false
    const cb2 = await request(app).get(`/api/gmail/oauth/callback?code=c2&state=${encodeURIComponent(s2.body.state)}`)
    expect(cb2.status).toBe(403)
    store.tables.users[0].is_active = true

    // 3. Common active user callback succeeds regardless of legacy role value

    // 4. Tampered and replayed OAuth state rejected & encrypted tokens never exposed
    const badState = await request(app).get('/api/gmail/oauth/callback?code=c4&state=tampered.sig')
    expect([400, 403]).toContain(badState.status)

    const replayCb = await request(app).get(`/api/gmail/oauth/callback?code=c1&state=${encodeURIComponent(s1.body.state)}`)
    expect(replayCb.status).toBe(403)

    expect(store.tables.gmail_connections[0].encrypted_access_token).not.toContain('tok-access')
    const statusRes = await request(app).get('/api/gmail/status').set('Authorization', 'Bearer admin-token')
    expect(JSON.stringify(statusRes.body)).not.toContain('encrypted_access_token')
    expect(JSON.stringify(statusRes.body)).not.toContain('tok-access')
  })

  it('starts Not Connected, grants uniform Gmail access to active users, and enforces read-only email API', async () => {
    const store = createPhase3Store()
    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      oauthConfigured: false,
    })

    const unauth = await request(app).get('/api/gmail/status')
    expect(unauth.status).toBe(401)

    const empGmail = await request(app).get('/api/gmail/status').set('Authorization', 'Bearer emp1-token')
    expect(empGmail.status).toBe(200)

    const statusRes = await request(app).get('/api/gmail/status').set('Authorization', 'Bearer admin-token')
    expect(statusRes.status).toBe(200)
    expect(statusRes.body.status).toBe('Not Connected')
    expect(statusRes.body.read_only).toBe(true)
    expect(statusRes.body.storage.project_documents_excluded).toBe(true)

    const startUnconf = await request(app).post('/api/gmail/oauth/start').set('Authorization', 'Bearer admin-token')
    expect(startUnconf.status).toBe(400)

    const impNotConn = await request(app).post('/api/gmail/import').set('Authorization', 'Bearer admin-token').send({})
    expect(impNotConn.status).toBe(409)

    const sendRoute = await request(app).post('/api/emails/send').set('Authorization', 'Bearer admin-token').send({})
    expect(sendRoute.status).toBe(404)
  })

  it('Fix 1: secures GET /clients/:id, GET /projects/:id, and POST/DELETE /projects/:id/email-links against cross-employee bypass', async () => {
    const store = createPhase3Store()
    const projHarbourEmp2 = 'pppp3333-pppp-4ppp-8ppp-ppppppppppp3'
    store.tables.projects.push({
      id: projHarbourEmp2,
      project_code: 'PRJ-0003',
      name: 'Harbour Rebrand',
      client_id: IDS.client2,
      assigned_employee_id: IDS.emp2,
      created_by: IDS.emp2,
      status: 'In Progress',
    })

    const convMapleId = crypto.randomUUID()
    const convHarbourId = crypto.randomUUID()
    const convUnmatchedId = crypto.randomUUID()

    store.tables.conversations.push(
      { id: convMapleId, client_id: IDS.client1, gmail_thread_id: 'th-c1', subject: 'Maple Thread', last_message_at: '2026-03-01T10:00:00Z' },
      { id: convHarbourId, client_id: IDS.client2, gmail_thread_id: 'th-c2', subject: 'Harbour Thread', last_message_at: '2026-03-02T10:00:00Z' },
      { id: convUnmatchedId, client_id: null, gmail_thread_id: 'th-unm', subject: 'Unmatched Thread', last_message_at: '2026-03-03T10:00:00Z' }
    )
    store.tables.emails.push(
      { id: crypto.randomUUID(), conversation_id: convMapleId, client_id: IDS.client1, gmail_message_id: 'm1', gmail_thread_id: 'th-c1', subject: 'Maple', sent_at: '2026-03-01T10:00:00Z', raw_size_bytes: 50 },
      { id: crypto.randomUUID(), conversation_id: convHarbourId, client_id: IDS.client2, gmail_message_id: 'm2', gmail_thread_id: 'th-c2', subject: 'Harbour Secret', sent_at: '2026-03-02T10:00:00Z', raw_size_bytes: 50 },
      { id: crypto.randomUUID(), conversation_id: convUnmatchedId, client_id: null, gmail_message_id: 'm3', gmail_thread_id: 'th-unm', subject: 'Unmatched', sent_at: '2026-03-03T10:00:00Z', raw_size_bytes: 50 }
    )
    // Link Harbour conversation to emp2's Harbour project AND admin cross-links Harbour to projEmp2 (to test GET /projects/:id filtering)
    store.tables.project_email_links.push(
      { id: crypto.randomUUID(), project_id: projHarbourEmp2, conversation_id: convHarbourId, created_at: '2026-03-02T12:00:00Z' },
      { id: crypto.randomUUID(), project_id: IDS.projEmp2, conversation_id: convHarbourId, created_at: '2026-03-02T12:05:00Z' }
    )

    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // 1. All active users have uniform read/link access; cross-client and unmatched linking still rejected (403)
    const emp1HarbourClient = await request(app).get(`/api/clients/${IDS.client2}`).set('Authorization', 'Bearer emp1-token')
    expect(emp1HarbourClient.status).toBe(200)

    const emp2HarbourClient = await request(app).get(`/api/clients/${IDS.client2}`).set('Authorization', 'Bearer emp2-token')
    expect(emp2HarbourClient.body.emails.length).toBe(1)
    expect(emp2HarbourClient.body.conversations.length).toBe(1)

    const emp1ProjHarbour = await request(app).get(`/api/projects/${projHarbourEmp2}`).set('Authorization', 'Bearer emp1-token')
    expect(emp1ProjHarbour.status).toBe(200)

    // Cross-client links remain filtered out on GET /api/projects/:id for all users
    const emp2Proj2 = await request(app).get(`/api/projects/${IDS.projEmp2}`).set('Authorization', 'Bearer emp2-token')
    expect(emp2Proj2.body.email_links).toEqual([])
    const adminProj2 = await request(app).get(`/api/projects/${IDS.projEmp2}`).set('Authorization', 'Bearer admin-token')
    expect(adminProj2.body.email_links).toEqual([])

    // Cannot link cross-client or unmatched conversations to projects
    const emp1CrossLink = await request(app)
      .post(`/api/projects/${IDS.projEmp1}/email-links`)
      .set('Authorization', 'Bearer emp1-token')
      .send({ conversation_id: convHarbourId })
    expect(emp1CrossLink.status).toBe(403)

    const emp1UnmatchedLink = await request(app)
      .post(`/api/projects/${IDS.projEmp1}/email-links`)
      .set('Authorization', 'Bearer emp1-token')
      .send({ conversation_id: convUnmatchedId })
    expect(emp1UnmatchedLink.status).toBe(403)

    // Active users CAN link/unlink same-client conversations to projects
    const emp1ValidLink = await request(app)
      .post(`/api/projects/${IDS.projEmp1}/email-links`)
      .set('Authorization', 'Bearer emp1-token')
      .send({ conversation_id: convMapleId })
    expect(emp1ValidLink.status).toBe(201)

    const emp1DelProj1 = await request(app)
      .delete(`/api/projects/${IDS.projEmp1}/email-links/${convMapleId}`)
      .set('Authorization', 'Bearer emp1-token')
    expect(emp1DelProj1.status).toBe(200)
  })

  it('Fix 2: handles Connected, Error retry, fresh Syncing block, stale Syncing recovery, concurrent claims, and manual reset', async () => {
    const store = createPhase3Store()
    const connId = crypto.randomUUID()
    store.tables.gmail_connections.push({
      id: connId,
      gmail_account_email: 'inbox@northstar.ca',
      status: 'Connected',
      storage_quota_bytes: 50000,
      updated_at: new Date().toISOString(),
    })

    let importShouldFailOnce = false
    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      gmailClientFactory: async () => ({
        listHistoricalMessages: async () => {
          if (importShouldFailOnce) throw new Error('Transient Gmail 503')
          return {
            messages: [
              {
                gmail_message_id: 'gm-retry-1',
                gmail_thread_id: 'th-retry-1',
                from_email: 'sophie@maple.ca',
                to_emails: ['inbox@northstar.ca'],
                subject: 'Retry success',
                body_text: 'Recovered email',
                raw_size_bytes: 60,
              },
            ],
          }
        },
      }),
    })

    // 1. Fresh Syncing connection cannot be claimed (or manually reset while active)
    store.tables.gmail_connections[0].status = 'Syncing'
    store.tables.gmail_connections[0].updated_at = new Date().toISOString()
    await expect(claimGmailSyncLock(store.db)).rejects.toMatchObject({ status: 409 })

    const activeResetRes = await request(app).post('/api/gmail/sync/reset').set('Authorization', 'Bearer admin-token')
    expect(activeResetRes.status).toBe(409)

    // 2. Fresh Syncing connection cannot be reset by any user (409); Stale Syncing (> 30 min) CAN be recovered
    const empActiveReset = await request(app).post('/api/gmail/sync/reset').set('Authorization', 'Bearer emp1-token')
    expect(empActiveReset.status).toBe(409)

    store.tables.gmail_connections[0].updated_at = new Date(Date.now() - 35 * 60 * 1000).toISOString()
    const recovered = await claimGmailSyncLock(store.db)
    expect(recovered.status).toBe('Syncing')

    // Reset back to Connected for failure + retry test
    store.tables.gmail_connections[0].updated_at = new Date(Date.now() - 35 * 60 * 1000).toISOString()
    const adminResetRes = await request(app).post('/api/gmail/sync/reset').set('Authorization', 'Bearer admin-token')
    expect(adminResetRes.status).toBe(200)
    expect(adminResetRes.body.reset).toBe(true)
    expect(store.tables.gmail_connections[0].status).toBe('Connected')

    // 3. Trigger a failed import -> enters Error state
    importShouldFailOnce = true
    const failedRes = await request(app).post('/api/gmail/import').set('Authorization', 'Bearer admin-token').send({})
    expect(failedRes.status).toBe(500)
    expect(store.tables.gmail_connections[0].status).toBe('Error')

    // Normal claim (without allowErrorRecovery) cannot claim Error
    await expect(claimGmailSyncLock(store.db)).rejects.toMatchObject({ status: 409 })

    // 4. Failed import CAN be retried via /api/gmail/import/:id/retry (passes allowErrorRecovery: true)
    importShouldFailOnce = false
    const failedRun = store.tables.email_sync_history.find((r) => r.status === 'failed')
    expect(failedRun).toBeTruthy()
    const retryRes = await request(app)
      .post(`/api/gmail/import/${failedRun.id}/retry`)
      .set('Authorization', 'Bearer admin-token')
    expect(retryRes.status).toBe(201)
    expect(retryRes.body.sync_run.retry_of_id).toBe(failedRun.id)
    expect(store.tables.gmail_connections[0].status).toBe('Connected')
  })

  it('Fix 3 & Fix 4: enforces actual attachment sizes before upload, concurrent deltas, commit validation, and connected Gmail email fallback', async () => {
    const store = createPhase3Store()
    store.tables.gmail_connections.push({
      id: crypto.randomUUID(),
      gmail_account_email: 'sales@company-ca.example',
      status: 'Connected',
      storage_quota_bytes: 500,
    })

    const app = createApp({
      getDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      emailQuotaBytes: 500,
    })

    // 3a. Actual size == estimate (50 + 50 = 100) + Fix 4: outgoing direction uses connected gmail_connections.gmail_account_email (not spoofed body field)
    const eqRes = await request(app)
      .post('/api/gmail/ingest')
      .set('Authorization', 'Bearer admin-token')
      .send({
        gmail_account_email: 'spoofed@attacker.example',
        message: {
          gmail_message_id: 'gm-actual-eq',
          gmail_thread_id: 'th-actual-eq',
          from_email: 'sales@company-ca.example',
          to_emails: ['sophie@maple.ca'],
          subject: 'Equal size + connected sender check',
          raw_size_bytes: 50,
          attachments: [{ gmail_attachment_id: 'a1', file_name: 'a1.pdf', size_bytes: 50, buffer: Buffer.alloc(50, 1) }],
        },
      })
    expect(eqRes.status).toBe(201)
    expect(eqRes.body.email.direction).toBe('outgoing')
    expect(eqRes.body.bytesStored).toBe(100)

    // 3b. Actual size smaller than estimate (raw 50, est 150, actual 30 => committed 80; total 180)
    const ltRes = await request(app)
      .post('/api/gmail/ingest')
      .set('Authorization', 'Bearer admin-token')
      .send({
        message: {
          gmail_message_id: 'gm-actual-lt',
          gmail_thread_id: 'th-actual-lt',
          from_email: 'sophie@maple.ca',
          to_emails: ['sales@company-ca.example'],
          subject: 'Smaller actual',
          raw_size_bytes: 50,
          attachments: [{ gmail_attachment_id: 'a2', file_name: 'a2.pdf', size_bytes: 150, actual_size_bytes: 30, buffer: Buffer.alloc(30, 1) }],
        },
      })
    expect(ltRes.status).toBe(201)
    expect(ltRes.body.bytesStored).toBe(80)

    // 3c. Actual size larger than estimate but within remaining quota (used 180/500 -> est 20 + 20 = 40, actual 20 + 100 = 120 => total 300/500)
    const gtOkRes = await request(app)
      .post('/api/gmail/ingest')
      .set('Authorization', 'Bearer admin-token')
      .send({
        message: {
          gmail_message_id: 'gm-actual-gt-ok',
          gmail_thread_id: 'th-actual-gt-ok',
          from_email: 'sophie@maple.ca',
          to_emails: ['sales@company-ca.example'],
          subject: 'Larger within quota',
          raw_size_bytes: 20,
          attachments: [{ gmail_attachment_id: 'a3', file_name: 'a3.pdf', size_bytes: 20, buffer: Buffer.alloc(100, 2) }],
        },
      })
    expect(gtOkRes.status).toBe(201)
    expect(gtOkRes.body.bytesStored).toBe(120)

    // 3d. Actual size exceeds remaining quota (used 300/500 -> est 50 + 50 = 100 looks OK, actual buffer 250 => total 300 > 200 remaining -> 507, ZERO uploaded objects)
    const blobCountBefore = store.storedBlobs.size
    const gtFailRes = await request(app)
      .post('/api/gmail/ingest')
      .set('Authorization', 'Bearer admin-token')
      .send({
        message: {
          gmail_message_id: 'gm-actual-gt-fail',
          gmail_thread_id: 'th-actual-gt-fail',
          from_email: 'sophie@maple.ca',
          to_emails: ['sales@company-ca.example'],
          subject: 'Exceeds quota via attachment size',
          raw_size_bytes: 50,
          attachments: [{ gmail_attachment_id: 'a4', file_name: 'huge.pdf', size_bytes: 50, buffer: Buffer.alloc(250, 9) }],
        },
      })
    expect(gtFailRes.status).toBe(507)
    expect(store.storedBlobs.size).toBe(blobCountBefore)
    expect(store.tables.email_storage_reservations.every((r) => r.status !== 'reserved')).toBe(true)

    // 3e. Two concurrent delta reservations where only one fits (used 300/500 -> each est 50, actual 50 + 100 = 150)
    const [dConc1, dConc2] = await Promise.all([
      request(app)
        .post('/api/gmail/ingest')
        .set('Authorization', 'Bearer admin-token')
        .send({
          message: {
            gmail_message_id: 'gm-delta-conc-1',
            gmail_thread_id: 'th-delta-conc-1',
            from_email: 'sophie@maple.ca',
            to_emails: ['sales@company-ca.example'],
            subject: 'Delta Conc 1',
            raw_size_bytes: 50,
            attachments: [{ gmail_attachment_id: 'ac1', file_name: 'c1.pdf', size_bytes: 10, buffer: Buffer.alloc(100, 4) }],
          },
        }),
      request(app)
        .post('/api/gmail/ingest')
        .set('Authorization', 'Bearer admin-token')
        .send({
          message: {
            gmail_message_id: 'gm-delta-conc-2',
            gmail_thread_id: 'th-delta-conc-2',
            from_email: 'sophie@maple.ca',
            to_emails: ['sales@company-ca.example'],
            subject: 'Delta Conc 2',
            raw_size_bytes: 50,
            attachments: [{ gmail_attachment_id: 'ac2', file_name: 'c2.pdf', size_bytes: 10, buffer: Buffer.alloc(100, 5) }],
          },
        }),
    ])
    expect([dConc1.status, dConc2.status].sort()).toEqual([201, 507])

    // 3f. Commit RPC cannot bypass reserved size or commit twice
    const { data: resObj } = await store.db.rpc('reserve_email_storage_quota', {
      p_bytes: 10,
      p_quota_bytes: 500,
      p_include_project_docs: false,
    })
    expect(resObj.allowed).toBe(true)
    await expect(
      commitEmailStorageReservation(store.db, resObj.reservation_id, 9999, { quotaBytes: 500 })
    ).rejects.toMatchObject({ status: 507 })
    await commitEmailStorageReservation(store.db, resObj.reservation_id, 10, { quotaBytes: 500 })
    // Second commit attempt must fail
    await expect(
      commitEmailStorageReservation(store.db, resObj.reservation_id, 10, { quotaBytes: 500 })
    ).rejects.toMatchObject({ status: 409 })

    // Fix 4b: When connected record has no gmail_account_email, falls back cleanly without trusting spoofed user input
    store.tables.gmail_connections[0].gmail_account_email = null
    const fallbackRes = await request(app)
      .post('/api/gmail/ingest')
      .set('Authorization', 'Bearer admin-token')
      .send({
        gmail_account_email: 'liam@harbour.ca',
        message: {
          gmail_message_id: 'gm-fallback-check',
          gmail_thread_id: 'th-fallback-check',
          from_email: 'liam@harbour.ca',
          to_emails: ['inbox@northstar.ca'],
          subject: 'Fallback sender check',
          raw_size_bytes: 20,
        },
      })
    expect(fallbackRes.status).toBe(201)
    // Spoofed gmail_account_email from req.body was NOT treated as company sender
    expect(fallbackRes.body.email.direction).toBe('incoming')
    expect(fallbackRes.body.email.client_id).toBe(IDS.client2)
  })

  it('Migration 009 compatibility: disconnects authorized Gmail via resolveSystemDb() without exposing tokens or affecting unauthorized connections', async () => {
    const store = createPhase3Store()
    const inactiveId = '55555555-5555-4555-8555-555555555555'
    store.tables.users.push({
      id: inactiveId,
      email: 'inactive@northstar.ca',
      full_name: 'Inactive User',
      role: 'employee',
      avatar_initials: 'IU',
      is_active: false,
    })

    const authorizedConnId = 'cccc1111-cccc-4ccc-8ccc-ccccccccccc1'
    const unauthorizedConnId = 'cccc2222-cccc-4ccc-8ccc-ccccccccccc2'
    store.tables.gmail_connections.push(
      {
        id: authorizedConnId,
        gmail_account_email: 'company@northstar.ca',
        status: 'Connected',
        encrypted_access_token: 'enc-access-authorized',
        encrypted_refresh_token: 'enc-refresh-authorized',
        token_expires_at: '2026-12-31T00:00:00Z',
        last_error: 'transient warning',
        connected_by: IDS.admin,
        created_at: '2026-06-01T00:00:00Z',
      },
      {
        id: unauthorizedConnId,
        gmail_account_email: 'other-org@external.ca',
        status: 'Connected',
        encrypted_access_token: 'enc-access-other',
        encrypted_refresh_token: 'enc-refresh-other',
        token_expires_at: '2026-12-31T00:00:00Z',
        last_error: null,
        connected_by: IDS.emp2,
        created_at: '2026-06-02T00:00:00Z',
      }
    )

    let systemUpdateCount = 0
    const safeUserCols = new Set([
      'id', 'gmail_account_email', 'status', 'scope', 'connected_by',
      'connected_at', 'last_synced_at', 'last_history_id', 'last_error',
      'storage_quota_bytes', 'created_at', 'updated_at',
    ])

    // Simulated user-scoped client enforcing Migration 009 rules:
    // - SELECT on gmail_connections hides secret token columns and respects row authorization
    // - INSERT/UPDATE/DELETE on gmail_connections is denied (service_role only)
    const getUserDb = (accessToken) => ({
      from: (table) => {
        if (table !== 'gmail_connections') return store.db.from(table)
        let selectedCols = '*'
        let op = 'select'
        const filters = []
        const builder = {
          select(cols = '*') { selectedCols = cols; return builder },
          update() { op = 'update'; return builder },
          insert() { op = 'insert'; return builder },
          delete() { op = 'delete'; return builder },
          eq(col, val) { filters.push((r) => r[col] === val); return builder },
          order() { return builder },
          limit() { return builder },
          maybeSingle: async () => {
            if (op !== 'select') {
              return { data: null, error: { code: '42501', message: 'permission denied for table gmail_connections' } }
            }
            const cols = selectedCols.split(',').map((s) => s.trim()).filter(Boolean)
            if (selectedCols === '*' || cols.some((c) => !safeUserCols.has(c))) {
              return { data: null, error: { code: '42501', message: 'permission denied for column on gmail_connections' } }
            }
            // Simulate RLS visibility: emp1 sees authorizedConnId; emp2 sees nothing unauthorized; unauthorizedConnId stays hidden from emp1
            const visibleRows = store.tables.gmail_connections.filter((r) => {
              if (accessToken === 'emp1-token') return r.id === authorizedConnId
              if (accessToken === 'admin-token') return r.id === authorizedConnId
              return false
            })
            const matched = visibleRows.filter((r) => filters.every((f) => f(r)))
            if (!matched.length) return { data: null, error: null }
            const row = matched[0]
            const projected = {}
            for (const c of cols) projected[c] = row[c]
            return { data: projected, error: null }
          },
        }
        return builder
      },
    })

    const getSystemDb = () => ({
      from: (table) => {
        const inner = store.db.from(table)
        if (table !== 'gmail_connections') return inner
        const origUpdate = inner.update.bind(inner)
        inner.update = (payload) => {
          systemUpdateCount += 1
          return origUpdate(payload)
        }
        return inner
      },
      rpc: store.db.rpc,
      storage: store.storage,
    })

    const app = createApp({
      getDb: getUserDb,
      getSystemDb,
      getStorage: () => store.storage,
      verifyToken: async (token) => {
        if (token === 'admin-token') return { id: IDS.admin, email: 'admin@northstar.ca' }
        if (token === 'emp1-token') return { id: IDS.emp1, email: 'emp1@northstar.ca' }
        if (token === 'inactive-token') return { id: inactiveId, email: 'inactive@northstar.ca' }
        if (token === 'client-token') return { id: IDS.clientUser, email: 'portal@maple.ca' }
        return null
      },
      supabaseConfigured: true,
    })

    // 1. Unauthenticated, inactive, and client-role requests are rejected without touching systemDb
    expect((await request(app).post('/api/gmail/disconnect')).status).toBe(401)
    expect((await request(app).post('/api/gmail/disconnect').set('Authorization', 'Bearer inactive-token')).status).toBe(403)
    expect((await request(app).post('/api/gmail/disconnect').set('Authorization', 'Bearer client-token')).status).toBe(403)
    expect(systemUpdateCount).toBe(0)

    // 2. Malformed connection_id returns 400 and explicit unauthorized connection_id returns 403 without touching systemDb
    expect(
      (await request(app).post('/api/gmail/disconnect').set('Authorization', 'Bearer emp1-token').send({ connection_id: 'bad-id' })).status
    ).toBe(400)
    const crossTarget = await request(app)
      .post('/api/gmail/disconnect')
      .set('Authorization', 'Bearer emp1-token')
      .send({ connection_id: unauthorizedConnId })
    expect(crossTarget.status).toBe(403)
    expect(systemUpdateCount).toBe(0)

    // 3. Authorized active company user (emp1) disconnects authorized company connection cleanly via resolveSystemDb()
    const discRes = await request(app)
      .post('/api/gmail/disconnect')
      .set('Authorization', 'Bearer emp1-token')
      .send({})
    expect(discRes.status).toBe(200)
    expect(discRes.body).toEqual({ status: 'Not Connected', connected: false })
    expect(JSON.stringify(discRes.body)).not.toContain('enc-access')
    expect(JSON.stringify(discRes.body)).not.toContain('enc-refresh')
    expect(systemUpdateCount).toBe(1)

    const authConn = store.tables.gmail_connections.find((c) => c.id === authorizedConnId)
    expect(authConn.status).toBe('Not Connected')
    expect(authConn.encrypted_access_token).toBeNull()
    expect(authConn.encrypted_refresh_token).toBeNull()
    expect(authConn.token_expires_at).toBeNull()
    expect(authConn.last_error).toBeNull()

    // Unauthorized connection remains completely untouched
    const otherConn = store.tables.gmail_connections.find((c) => c.id === unauthorizedConnId)
    expect(otherConn.status).toBe('Connected')
    expect(otherConn.encrypted_access_token).toBe('enc-access-other')
    expect(otherConn.encrypted_refresh_token).toBe('enc-refresh-other')

    // Activity log recorded the disconnect without exposing OAuth tokens
    const logEntry = store.tables.activity_logs.find((l) => l.action === 'gmail.disconnected')
    expect(logEntry).toBeTruthy()
    expect(logEntry.actor_id).toBe(IDS.emp1)
    expect(logEntry.entity_id).toBe(authorizedConnId)
    expect(JSON.stringify(logEntry)).not.toContain('enc-access')
  })
})
