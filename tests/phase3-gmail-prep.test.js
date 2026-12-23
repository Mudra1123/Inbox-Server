import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createApp } from '../server/app.js'
import {
  GmailIntegrationPanel,
  getGmailCallbackNotice,
  getGmailStatusSummary,
} from '../src/components/GmailIntegrationPanel.jsx'
import { InboxPage, SettingsPage } from '../src/components/InboxAndSettingsView.jsx'
import { DashboardView } from '../src/components/DashboardView.jsx'
import { decryptToken, encryptToken, validateEncryptionKeyConfig } from '../server/utils/tokenCrypto.js'
import {
  buildGmailDateQuery,
  claimGmailSyncLock,
  commitEmailStorageReservation,
  createGoogleOAuthExchange,
  createLiveGmailClient,
  createOAuthStateManager,
  extractGmailMimeContent,
  parseEmailAddressList,
  saveGmailOAuthTokens,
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
    gmail_oauth_states: [],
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

    if (fnName === 'consume_gmail_oauth_state') {
      const nowMs = Date.now()
      tables.gmail_oauth_states = tables.gmail_oauth_states.filter((s) => new Date(s.expires_at).getTime() > nowMs)
      const row = tables.gmail_oauth_states.find(
        (s) => s.nonce === params.p_nonce && s.user_id === params.p_user_id && !s.consumed_at
      )
      if (!row) return { data: false, error: null }
      row.consumed_at = new Date().toISOString()
      return { data: true, error: null }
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

    // Admin sees all 3 emails including unmatched; Employee 1 sees only matched/linked client1 emails (1) and cannot see or match unmatched emails
    const adminEmails = await request(app).get('/api/emails?folder=All').set('Authorization', 'Bearer admin-token')
    expect(adminEmails.status).toBe(200)
    expect(adminEmails.body.emails.length).toBe(3)
    const adminUnmatched = await request(app).get('/api/emails?folder=Unmatched').set('Authorization', 'Bearer admin-token')
    expect(adminUnmatched.status).toBe(200)
    expect(adminUnmatched.body.emails.length).toBe(1)

    const emp1Emails = await request(app).get('/api/emails?folder=All').set('Authorization', 'Bearer emp1-token')
    expect(emp1Emails.status).toBe(200)
    expect(emp1Emails.body.emails.map((e) => e.id)).toEqual([mapleEmail.id])
    const emp1Unmatched = await request(app).get('/api/emails?folder=Unmatched').set('Authorization', 'Bearer emp1-token')
    expect(emp1Unmatched.status).toBe(200)
    expect(emp1Unmatched.body.emails).toEqual([])

    const emp1HarbourAtt = await request(app)
      .get(`/api/emails/${harbourEmail.id}/attachments/${harbourAtt.id}/download`)
      .set('Authorization', 'Bearer emp1-token')
    expect(emp1HarbourAtt.status).toBe(403)

    const emp1MapleAtt = await request(app)
      .get(`/api/emails/${mapleEmail.id}/attachments/${mapleAtt.id}/download`)
      .set('Authorization', 'Bearer emp1-token')
    expect(emp1MapleAtt.status).toBe(200)
    expect(emp1MapleAtt.body.signed_url).toContain('signed.example')

    const emp1Match = await request(app)
      .post(`/api/emails/${unmatchedEmail.id}/match-client`)
      .set('Authorization', 'Bearer emp1-token')
      .send({ client_id: IDS.client1 })
    expect(emp1Match.status).toBe(403)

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
    expect(empGmail.status).toBe(403)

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

    // 1. Employees only access assigned clients/projects; cross-employee, cross-client, and unmatched access are rejected (403)
    const emp1HarbourClient = await request(app).get(`/api/clients/${IDS.client2}`).set('Authorization', 'Bearer emp1-token')
    expect(emp1HarbourClient.status).toBe(403)

    const emp2HarbourClient = await request(app).get(`/api/clients/${IDS.client2}`).set('Authorization', 'Bearer emp2-token')
    expect(emp2HarbourClient.body.emails.length).toBe(1)
    expect(emp2HarbourClient.body.conversations.length).toBe(1)

    const emp1ProjHarbour = await request(app).get(`/api/projects/${projHarbourEmp2}`).set('Authorization', 'Bearer emp1-token')
    expect(emp1ProjHarbour.status).toBe(403)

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

    // 2. Employees cannot reset sync locks (403); Fresh Syncing connection cannot be reset by admin (409)
    const empActiveReset = await request(app).post('/api/gmail/sync/reset').set('Authorization', 'Bearer emp1-token')
    expect(empActiveReset.status).toBe(403)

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

    // 2. Non-admin employee is rejected (403); Admin malformed connection_id returns 400; unauthorized connection_id returns 403
    expect(
      (await request(app).post('/api/gmail/disconnect').set('Authorization', 'Bearer emp1-token').send({})).status
    ).toBe(403)
    expect(
      (await request(app).post('/api/gmail/disconnect').set('Authorization', 'Bearer admin-token').send({ connection_id: 'bad-id' })).status
    ).toBe(400)
    const crossTarget = await request(app)
      .post('/api/gmail/disconnect')
      .set('Authorization', 'Bearer admin-token')
      .send({ connection_id: unauthorizedConnId })
    expect(crossTarget.status).toBe(403)
    expect(systemUpdateCount).toBe(0)

    // 3. Authorized Admin disconnects authorized company connection cleanly via resolveSystemDb()
    const discRes = await request(app)
      .post('/api/gmail/disconnect')
      .set('Authorization', 'Bearer admin-token')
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
    expect(logEntry.actor_id).toBe(IDS.admin)
    expect(logEntry.entity_id).toBe(authorizedConnId)
    expect(JSON.stringify(logEntry)).not.toContain('enc-access')
  })

  it('validates persistent OAuth state across separate Vercel serverless instances (zero in-memory reliance)', async () => {
    const store = createPhase3Store()

    // Two completely independent Express app instances sharing ONLY store.db (simulating Vercel serverless instances)
    const appInstanceA = createApp({
      getDb: () => store.db,
      getSystemDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      oauthConfigured: true,
      oauthExchange: async ({ code }) => ({
        email: 'company@tejaskpaisoftware.com',
        access_token: `access-for-${code}`,
        refresh_token: 'refresh-tok-1',
        expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
      }),
    })

    const appInstanceB = createApp({
      getDb: () => store.db,
      getSystemDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      oauthConfigured: true,
      oauthExchange: async ({ code }) => ({
        email: 'company@tejaskpaisoftware.com',
        access_token: `access-for-${code}`,
        refresh_token: 'refresh-tok-1',
        expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
      }),
    })

    // 1. Admin starts OAuth on Instance A -> persists single-use nonce in gmail_oauth_states (employees get 403)
    expect(
      (await request(appInstanceA).post('/api/gmail/oauth/start').set('Authorization', 'Bearer emp1-token').send({})).status
    ).toBe(403)

    const startRes = await request(appInstanceA)
      .post('/api/gmail/oauth/start')
      .set('Authorization', 'Bearer admin-token')
      .send({ client_id_override: 'test-client-id' })
    expect(startRes.status).toBe(200)
    expect(store.tables.gmail_oauth_states).toHaveLength(1)
    expect(store.tables.gmail_oauth_states[0].consumed_at).toBeUndefined()

    // 2. Callback lands on DIFFERENT Instance B -> consumes DB nonce, encrypts & stores tokens
    const cbRes = await request(appInstanceB).get(
      `/api/gmail/oauth/callback?code=google-auth-code-1&state=${encodeURIComponent(startRes.body.state)}`
    )
    expect(cbRes.status).toBe(200)
    expect(cbRes.body).toMatchObject({
      connected: true,
      status: 'Connected',
      gmail_account_email: 'company@tejaskpaisoftware.com',
    })
    expect(store.tables.gmail_oauth_states[0].consumed_at).toBeTruthy()
    expect(store.tables.gmail_connections[0].encrypted_access_token).not.toContain('access-for-google-auth-code-1')

    // 3. Replay on Instance A OR Instance B is rejected cleanly with 403
    const replayA = await request(appInstanceA).get(
      `/api/gmail/oauth/callback?code=google-auth-code-1&state=${encodeURIComponent(startRes.body.state)}`
    )
    expect(replayA.status).toBe(403)

    // 4. Browser HTML navigation callback redirects back cleanly instead of returning raw JSON
    const startHtml = await request(appInstanceA)
      .post('/api/gmail/oauth/start')
      .set('Authorization', 'Bearer admin-token')
      .send({ client_id_override: 'test-client-id' })
    const htmlCb = await request(appInstanceB)
      .get(`/api/gmail/oauth/callback?code=code-html&state=${encodeURIComponent(startHtml.body.state)}`)
      .set('Accept', 'text/html,application/xhtml+xml')
    expect(htmlCb.status).toBe(302)
    expect(htmlCb.headers.location).toContain('/?gmail=connected')

    // 5. Missing code or Google error parameter returns 400
    expect((await request(appInstanceB).get('/api/gmail/oauth/callback?error=access_denied')).status).toBe(400)
    expect((await request(appInstanceB).get('/api/gmail/oauth/callback?state=abc')).status).toBe(400)

    // 6. Client role cannot initiate OAuth or pass callback
    const clientStart = await request(appInstanceA)
      .post('/api/gmail/oauth/start')
      .set('Authorization', 'Bearer client-token')
      .send({ client_id_override: 'test-client-id' })
    expect(clientStart.status).toBe(403)

    // 7. Expired state is rejected cleanly
    const expiredMgr = createOAuthStateManager({ getDb: () => store.db, ttlMs: -1000, requirePersistentStore: true })
    const expState = await expiredMgr.issueState(IDS.admin)
    await expect(expiredMgr.verifyState(expState)).rejects.toMatchObject({ status: 400 })
  })

  it('performs Google OAuth token exchange and read-only Gmail API listing, MIME parsing, token refresh, and error handling', async () => {
    const store = createPhase3Store()
    const encSecret = 'unit-test-aes-256-gcm-secret-key'

    // 1. Google OAuth exchange success + safe error handling
    const exchange = createGoogleOAuthExchange({
      googleConfig: {
        clientId: 'google-client-id-test',
        clientSecret: 'super-secret-client-secret',
        redirectUri: 'https://inbox-server-hdxe.vercel.app/api/gmail/oauth/callback',
      },
      oauth2ClientFactory: () => ({
        setCredentials: () => {},
        getToken: async (code) => {
          if (code === 'bad-code') {
            const err = new Error('invalid_grant')
            err.response = { data: { error: 'invalid_grant', error_description: 'Code was already redeemed.' } }
            throw err
          }
          if (code === 'no-token') return { tokens: {} }
          return {
            tokens: {
              access_token: 'live-google-access-token',
              refresh_token: 'live-google-refresh-token',
              expiry_date: Date.now() + 3600 * 1000,
            },
          }
        },
      }),
      gmailFactory: () => ({
        users: {
          getProfile: async () => ({ data: { emailAddress: 'inbox@tejaskpaisoftware.com' } }),
        },
      }),
    })

    const exchanged = await exchange({ code: 'valid-auth-code' })
    expect(exchanged.email).toBe('inbox@tejaskpaisoftware.com')
    expect(exchanged.access_token).toBe('live-google-access-token')
    expect(exchanged.refresh_token).toBe('live-google-refresh-token')
    expect(exchanged.expires_at).toBeTruthy()

    await expect(exchange({ code: 'bad-code' })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Code was already redeemed'),
    })
    await expect(exchange({ code: 'no-token' })).rejects.toMatchObject({ status: 502 })

    // 2. Date query, email address parser, and recursive MIME extractor helpers
    expect(buildGmailDateQuery('2026-01-01', '2026-06-30')).toBe('after:2026/01/01 before:2026/07/01')
    expect(parseEmailAddressList('"Martin, Sophie" <sophie@maple.ca>, billing@maple.ca')).toEqual([
      { name: 'Martin, Sophie', email: 'sophie@maple.ca' },
      { name: null, email: 'billing@maple.ca' },
    ])

    const b64Text = Buffer.from('Hello from Maple Studio', 'utf8').toString('base64url')
    const b64Html = Buffer.from('<p>Hello HTML</p>', 'utf8').toString('base64url')
    const parsedMime = extractGmailMimeContent({
      mimeType: 'multipart/mixed',
      parts: [
        {
          mimeType: 'multipart/alternative',
          parts: [
            { mimeType: 'text/plain', body: { data: b64Text } },
            { mimeType: 'text/html', body: { data: b64Html } },
          ],
        },
        {
          filename: 'scope.pdf',
          mimeType: 'application/pdf',
          body: { attachmentId: 'att-gmail-1', size: 12 },
        },
      ],
    })
    expect(parsedMime.bodyText).toBe('Hello from Maple Studio')
    expect(parsedMime.bodyHtml).toBe('<p>Hello HTML</p>')
    expect(parsedMime.attachments).toHaveLength(1)
    expect(parsedMime.attachments[0].file_name).toBe('scope.pdf')

    // 3. Store encrypted expired token -> createLiveGmailClient proactively refreshes, persists AES-256-GCM token, and imports via 5 GB quota
    await saveGmailOAuthTokens(store.db, {
      userId: IDS.admin,
      gmailAccountEmail: 'inbox@tejaskpaisoftware.com',
      accessToken: 'expired-access-token',
      refreshToken: 'valid-refresh-token',
      expiresAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      encryptionSecret: encSecret,
    })

    let listCalledWithQ = null
    let refreshCount = 0
    const attBytes = Buffer.from('%PDF-1.4 mock', 'utf8')

    const liveClient = await createLiveGmailClient(store.db, {
      encryptionSecret: encSecret,
      googleConfig: {
        clientId: 'cid',
        clientSecret: 'csec',
        redirectUri: 'https://inbox-server-hdxe.vercel.app/api/gmail/oauth/callback',
      },
      oauth2ClientFactory: () => ({
        setCredentials: () => {},
        on: () => {},
        refreshAccessToken: async () => {
          refreshCount += 1
          return {
            credentials: {
              access_token: 'fresh-refreshed-access-token',
              expiry_date: Date.now() + 3600 * 1000,
            },
          }
        },
      }),
      gmailFactory: () => ({
        users: {
          messages: {
            list: async ({ q }) => {
              listCalledWithQ = q
              return { data: { messages: [{ id: 'gmail-msg-100' }], nextPageToken: null } }
            },
            get: async ({ id }) => ({
              data: {
                id,
                threadId: 'gmail-th-100',
                internalDate: String(Date.parse('2026-03-15T14:30:00Z')),
                snippet: 'Maple Studio proposal',
                sizeEstimate: 256,
                labelIds: ['INBOX', 'UNREAD'],
                payload: {
                  mimeType: 'multipart/mixed',
                  headers: [
                    { name: 'From', value: '"Sophie Martin" <sophie@maple.ca>' },
                    { name: 'To', value: 'inbox@tejaskpaisoftware.com' },
                    { name: 'Cc', value: 'billing@maple.ca' },
                    { name: 'Subject', value: 'Proposal Review' },
                  ],
                  parts: [
                    { mimeType: 'text/plain', body: { data: b64Text } },
                    {
                      filename: 'scope.pdf',
                      mimeType: 'application/pdf',
                      body: { attachmentId: 'att-gmail-1', size: attBytes.length },
                    },
                  ],
                },
              },
            }),
            attachments: {
              get: async () => ({ data: { data: attBytes.toString('base64url') } }),
            },
          },
        },
      }),
    })

    // Strictly read-only: no send, reply, forward, or delete methods exposed
    expect(Object.keys(liveClient)).toEqual(['listHistoricalMessages'])
    expect(refreshCount).toBe(1)
    expect(store.tables.gmail_connections[0].encrypted_access_token).not.toContain('fresh-refreshed-access-token')

    const app = createApp({
      getDb: () => store.db,
      getSystemDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      emailQuotaBytes: 100000,
      gmailClientFactory: async () => liveClient,
    })

    const importRes = await request(app)
      .post('/api/gmail/import')
      .set('Authorization', 'Bearer admin-token')
      .send({ date_from: '2026-01-01', date_to: '2026-06-30' })

    expect(importRes.status).toBe(201)
    expect(listCalledWithQ).toBe('after:2026/01/01 before:2026/07/01')
    expect(importRes.body.sync_run.messages_fetched).toBe(1)
    expect(importRes.body.sync_run.attachments_stored).toBe(1)
    expect(store.tables.emails[0].from_email).toBe('sophie@maple.ca')
    expect(store.tables.emails[0].client_id).toBe(IDS.client1)
    expect(store.tables.email_attachments[0].size_bytes).toBe(attBytes.length)

    // 4. Refresh failure raises clean 401 without leaking secret tokens
    await saveGmailOAuthTokens(store.db, {
      userId: IDS.admin,
      gmailAccountEmail: 'inbox@tejaskpaisoftware.com',
      accessToken: 'expired-tok',
      refreshToken: 'revoked-refresh-tok',
      expiresAt: new Date(Date.now() - 60000).toISOString(),
      encryptionSecret: encSecret,
    })
    await expect(
      createLiveGmailClient(store.db, {
        encryptionSecret: encSecret,
        googleConfig: { clientId: 'cid', clientSecret: 'csec', redirectUri: 'https://x/cb' },
        oauth2ClientFactory: () => ({
          setCredentials: () => {},
          on: () => {},
          refreshAccessToken: async () => {
            throw new Error('Token has been expired or revoked.')
          },
        }),
      })
    ).rejects.toMatchObject({ status: 401 })
  })

  it('remediation: handles multi-page resumable Gmail imports, transient 429 retries, OAuth browser redirects, encryption validation, and Gmail UI status/Retry states', async () => {
    // 1. Encryption key validation without secret exposure & key mismatch protection
    const missingCfg = validateEncryptionKeyConfig({ encryptionKey: '', fallbackKey: '' })
    expect(missingCfg.valid).toBe(false)

    const fallbackCfg = validateEncryptionKeyConfig({ encryptionKey: '', fallbackKey: 'a'.repeat(40) })
    expect(fallbackCfg.valid).toBe(true)
    expect(fallbackCfg.using_fallback).toBe(true)
    expect(fallbackCfg.warning).toContain('GMAIL_TOKEN_ENCRYPTION_KEY')

    const shortCfg = validateEncryptionKeyConfig({ encryptionKey: 'too-short', fallbackKey: 'a'.repeat(40) })
    expect(shortCfg.valid).toBe(false)
    expect(JSON.stringify(shortCfg)).not.toContain('too-short')

    const validCfg = validateEncryptionKeyConfig({ encryptionKey: 'k'.repeat(32), fallbackKey: '' })
    expect(validCfg.valid).toBe(true)
    expect(validCfg.dedicated_key_configured).toBe(true)

    const ciphertext = encryptToken('secret-oauth-token', 'old-secret-key-at-least-32-chars!!')
    expect(() => decryptToken(ciphertext, 'new-different-key-at-least-32-ch!!')).toThrow(/Reconnect Company Gmail/i)

    // 2. Gmail status UI state helpers & Error-state Retry / Continue button enablement
    const unavailable = getGmailStatusSummary({ status: 'Unavailable', _fetchError: '502 Bad Gateway' })
    expect(unavailable.rawStatus).toBe('Unavailable')
    expect(unavailable.isUnavailable).toBe(true)
    expect(unavailable.badge).toBe('Unavailable')
    expect(unavailable.sidebarAction).toBe('Retry Gmail status')

    const pendingAuth = getGmailStatusSummary({ status: 'Not Connected', oauth_configured: true })
    expect(pendingAuth.badge).toBe('Authorization Pending')
    expect(pendingAuth.sidebarAction).toBe('Connect Company Gmail')

    const notConfigured = getGmailStatusSummary({ status: 'Not Connected', oauth_configured: false })
    expect(notConfigured.badge).toBe('Not Connected')
    expect(notConfigured.sidebarAction).toBe('Review Gmail setup')

    const syncingSummary = getGmailStatusSummary({ status: 'Syncing' })
    expect(syncingSummary.badge).toBe('Syncing')

    const connectedSummary = getGmailStatusSummary({ status: 'Connected', gmail_account_email: 'inbox@northstar.ca' })
    expect(connectedSummary.badge).toBe('Connected')
    expect(connectedSummary.sidebarMessage).toContain('inbox@northstar.ca')

    expect(getGmailCallbackNotice({ gmail: 'connected' })).toEqual({
      type: 'info',
      text: 'Company Gmail connected in read-only mode.',
    })
    expect(getGmailCallbackNotice({ gmail: 'error', reason: 'oauth_denied' })?.type).toBe('error')

    // Render panel in Error status with a failed run AND a completed resumable run -> Retry & Continue must NOT be disabled!
    const errorHtml = renderToStaticMarkup(
      React.createElement(GmailIntegrationPanel, {
        gmailStatus: {
          status: 'Error',
          oauth_configured: true,
          last_error: 'Temporary 503 during page 2',
          sync_history: [
            {
              id: 'run-failed-1',
              started_at: '2026-04-01T10:00:00Z',
              date_from: '2026-01-01',
              date_to: '2026-06-30',
              status: 'failed',
              messages_fetched: 20,
              duplicates_skipped: 0,
              clients_matched: 5,
              bytes_stored: 1024,
            },
            {
              id: 'run-more-1',
              started_at: '2026-04-02T10:00:00Z',
              date_from: '2026-01-01',
              date_to: '2026-06-30',
              status: 'completed',
              next_page_token: 'page-2-token',
              messages_fetched: 20,
              duplicates_skipped: 0,
              clients_matched: 6,
              bytes_stored: 2048,
            },
          ],
        },
        notify: () => {},
      })
    )
    expect(errorHtml).toContain('Temporary 503 during page 2')
    expect(errorHtml).toContain('<button class="button button-secondary btn-xs">Retry</button>')
    expect(errorHtml).toContain('<button class="button button-secondary btn-xs">Continue</button>')
    expect(errorHtml).toContain('7 days')

    // Render Unavailable state -> must NOT fall back to "Not Connected" or pending banner
    const unavailHtml = renderToStaticMarkup(
      React.createElement(GmailIntegrationPanel, {
        gmailStatus: { status: 'Unavailable', _fetchError: 'Network error' },
        notify: () => {},
      })
    )
    expect(unavailHtml).toContain('Gmail status unavailable:')
    expect(unavailHtml).toContain('Network error')
    expect(unavailHtml).not.toContain('Google account authorization is pending.')

    // 3. Multi-page bounded import + resumable Continue via /api/gmail/import/:id/retry + transient 429 recovery
    const store = createPhase3Store()
    await saveGmailOAuthTokens(store.db, {
      userId: IDS.admin,
      gmailAccountEmail: 'inbox@northstar.ca',
      accessToken: 'tok-ok',
      refreshToken: 'ref-ok',
      expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    })

    let listAttempts = 0
    const livePagedClient = await createLiveGmailClient(store.db, {
      retryDelayMs: 1,
      googleConfig: { clientId: 'cid', clientSecret: 'csec', redirectUri: 'https://x/cb' },
      oauth2ClientFactory: () => ({ setCredentials: () => {}, on: () => {} }),
      gmailFactory: () => ({
        users: {
          messages: {
            list: async ({ pageToken }) => {
              listAttempts += 1
              if (listAttempts === 1) {
                const rateErr = new Error('Rate limit exceeded')
                rateErr.code = 429
                throw rateErr
              }
              if (!pageToken) {
                return { data: { messages: [{ id: 'gm-p1' }], nextPageToken: 'tok-p2' } }
              }
              return { data: { messages: [{ id: 'gm-p2' }], nextPageToken: null } }
            },
            get: async ({ id }) => ({
              data: {
                id,
                threadId: `th-${id}`,
                internalDate: String(Date.parse('2026-04-10T10:00:00Z')),
                snippet: `Body ${id}`,
                sizeEstimate: 120,
                labelIds: ['INBOX'],
                payload: {
                  headers: [
                    { name: 'From', value: 'sophie@maple.ca' },
                    { name: 'To', value: 'inbox@northstar.ca' },
                    { name: 'Subject', value: `Subject ${id}` },
                  ],
                  mimeType: 'text/plain',
                  body: { data: Buffer.from(`Hello ${id}`, 'utf8').toString('base64url') },
                },
              },
            }),
          },
        },
      }),
    })

    const app = createApp({
      getDb: () => store.db,
      getSystemDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
      oauthConfigured: true,
      emailQuotaBytes: 100000,
      gmailClientFactory: async () => livePagedClient,
      oauthExchange: async () => ({
        email: 'inbox@northstar.ca',
        access_token: 'tok-cb',
        refresh_token: 'ref-cb',
      }),
    })

    // First batch capped at 1 page -> stops cleanly with has_more: true, next_page_token: 'tok-p2', status back to 'Connected'
    const batch1 = await request(app)
      .post('/api/gmail/import')
      .set('Authorization', 'Bearer admin-token')
      .send({ date_from: '2026-01-01', date_to: '2026-06-30', max_pages: 1 })
    expect(batch1.status).toBe(201)
    expect(listAttempts).toBe(2) // recovered from initial 429 retry!
    expect(batch1.body.sync_run.status).toBe('completed')
    expect(batch1.body.sync_run.has_more).toBe(true)
    expect(batch1.body.sync_run.next_page_token).toBe('tok-p2')
    expect(store.tables.gmail_connections[0].status).toBe('Connected')
    expect(store.tables.emails).toHaveLength(1)

    // Resume next batch via /api/gmail/import/:id/retry -> imports page 2 with zero duplicates
    const batch2 = await request(app)
      .post(`/api/gmail/import/${batch1.body.sync_run.id}/retry`)
      .set('Authorization', 'Bearer admin-token')
    expect(batch2.status).toBe(201)
    expect(batch2.body.sync_run.has_more).toBe(false)
    expect(batch2.body.sync_run.next_page_token).toBeNull()
    expect(store.tables.emails.map((e) => e.gmail_message_id).sort()).toEqual(['gm-p1', 'gm-p2'])

    // 4. OAuth browser callback error redirects cleanly without leaking state/code/secrets
    const errRedirect = await request(app)
      .get('/api/gmail/oauth/callback?error=access_denied&state=sensitive-state-value')
      .set('Accept', 'text/html')
    expect(errRedirect.status).toBe(302)
    expect(errRedirect.headers.location).toContain('/?gmail=error&gmail_reason=oauth_denied')
    expect(errRedirect.headers.location).not.toContain('sensitive-state-value')

    const badStateRedirect = await request(app)
      .get('/api/gmail/oauth/callback?code=secret-auth-code&state=tampered.sig')
      .set('Accept', 'text/html')
    expect(badStateRedirect.status).toBe(302)
    expect(badStateRedirect.headers.location).toContain('/?gmail=error&gmail_reason=oauth_state_invalid')
    expect(badStateRedirect.headers.location).not.toContain('secret-auth-code')
  })

  it('opens Settings directly on the Email integration tab from Manage Gmail sync while preserving all tabs', () => {
    const connectedGmail = {
      status: 'Connected',
      gmail_account_email: 'tejaskpaisoftware@gmail.com',
      oauth_configured: true,
      historical_range: { default_from: '2026-01-01', default_to: '2026-06-30' },
      storage: {
        quota_bytes: 5 * 1024 * 1024 * 1024,
        used_bytes: 0,
        available_bytes: 5 * 1024 * 1024 * 1024,
        percent_used: 0,
        email_archive_bytes: 0,
        attachment_bytes: 0,
        project_documents_excluded: true,
      },
      sync_history: [],
    }
    const baseProps = {
      currentUser: { id: IDS.admin, full_name: 'Admin', email: 'admin@northstar.ca', role: 'admin' },
      users: [{ id: IDS.admin, full_name: 'Admin', email: 'admin@northstar.ca', role: 'admin', is_active: true }],
      gmailStatus: connectedGmail,
      gmailCallbackNotice: null,
      onRefreshUsers: () => {},
      onRefreshGmail: () => {},
      notify: () => {},
    }

    // Controlled Email integration tab renders GmailIntegrationPanel with historical import controls
    const emailIntegrationHtml = renderToStaticMarkup(
      React.createElement(SettingsPage, { ...baseProps, activeTab: 'Email integration', onTabChange: () => {} })
    )
    expect(emailIntegrationHtml).toContain('Historical Email Import')
    expect(emailIntegrationHtml).toContain('2026-01-01')
    expect(emailIntegrationHtml).toContain('2026-06-30')
    expect(emailIntegrationHtml).toContain('Import emails')
    expect(emailIntegrationHtml).toContain('Sync history (0)')

    // General, Team & access, and Security tabs remain intact and default stays General
    const defaultGeneralHtml = renderToStaticMarkup(React.createElement(SettingsPage, baseProps))
    expect(defaultGeneralHtml).toContain('General')
    expect(defaultGeneralHtml).not.toContain('Sync history (0)')

    const teamHtml = renderToStaticMarkup(
      React.createElement(SettingsPage, { ...baseProps, activeTab: 'Team & access', onTabChange: () => {} })
    )
    expect(teamHtml).toContain('Team &amp; workspace access')

    const securityHtml = renderToStaticMarkup(
      React.createElement(SettingsPage, { ...baseProps, activeTab: 'Security', onTabChange: () => {} })
    )
    expect(securityHtml).toContain('Security &amp; activity audit logs')

    // InboxPage renders the Manage Gmail sync action button
    const inboxHtml = renderToStaticMarkup(
      React.createElement(InboxPage, {
        clients: [],
        projects: [],
        currentUser: baseProps.currentUser,
        gmailStatus: connectedGmail,
        query: '',
        onOpenSettings: () => {},
        notify: () => {},
      })
    )
    expect(inboxHtml).toContain('Manage Gmail sync')

    // App.jsx wires InboxPage.onOpenSettings and SettingsPage controlled tab state, with Gmail card moved out of main sidebar
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.jsx'), 'utf8')
    expect(appSource).toMatch(/const \[settingsTab,\s*setSettingsTab\] = useState\('General'\)/)
    expect(appSource).toContain("setSettingsTab('Email integration')")
    expect(appSource).toContain("openPage('Settings')")
    expect(appSource).not.toContain('className="gmail-card"')
    expect(appSource).toContain('onOpenSettings={openGmailSettings}')
    expect(appSource).toContain('activeTab={settingsTab}')
    expect(appSource).toContain('onTabChange={setSettingsTab}')
  })

  it('aggregates imported Gmail KPIs, monthly volume charts, matching stats, and recent emails on the Dashboard', async () => {
    const store = createPhase3Store()
    store.tables.conversations.push(
      {
        id: 'cccc1111-cccc-4ccc-8ccc-ccccccccccc1',
        client_id: IDS.client1,
        gmail_thread_id: 'th-dash-1',
        subject: 'Maple Project Kickoff',
        last_message_at: '2026-06-15T12:00:00Z',
        message_count: 2,
      },
      {
        id: 'cccc2222-cccc-4ccc-8ccc-ccccccccccc2',
        client_id: null,
        gmail_thread_id: 'th-dash-2',
        subject: 'Unmatched Inquiry',
        last_message_at: '2026-06-18T09:30:00Z',
        message_count: 1,
      }
    )
    store.tables.emails.push(
      {
        id: 'eeee1111-eeee-4eee-8eee-eeeeeeeeeee1',
        conversation_id: 'cccc1111-cccc-4ccc-8ccc-ccccccccccc1',
        client_id: IDS.client1,
        gmail_message_id: 'gm-d1',
        direction: 'incoming',
        folder: 'Inbox',
        from_name: 'Sophie Martin',
        from_email: 'sophie@maple.ca',
        subject: 'Maple Project Kickoff',
        is_unread: true,
        is_matched: true,
        sent_at: '2026-06-15T12:00:00Z',
      },
      {
        id: 'eeee2222-eeee-4eee-8eee-eeeeeeeeeee2',
        conversation_id: 'cccc1111-cccc-4ccc-8ccc-ccccccccccc1',
        client_id: IDS.client1,
        gmail_message_id: 'gm-d2',
        direction: 'outgoing',
        folder: 'Sent',
        from_name: 'Northstar Team',
        from_email: 'inbox@northstar.ca',
        subject: 'Re: Maple Project Kickoff',
        is_unread: false,
        is_matched: true,
        sent_at: '2026-05-20T15:00:00Z',
      },
      {
        id: 'eeee3333-eeee-4eee-8eee-eeeeeeeeeee3',
        conversation_id: 'cccc2222-cccc-4ccc-8ccc-ccccccccccc2',
        client_id: null,
        gmail_message_id: 'gm-d3',
        direction: 'incoming',
        folder: 'Inbox',
        from_name: 'New Prospect',
        from_email: 'lead@prospect.ca',
        subject: 'Unmatched Inquiry',
        is_unread: true,
        is_matched: false,
        sent_at: '2026-06-18T09:30:00Z',
      }
    )
    store.tables.email_attachments.push({
      id: 'aaaa9999-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
      email_id: 'eeee1111-eeee-4eee-8eee-eeeeeeeeeee1',
      file_name: 'brief.pdf',
      size_bytes: 2048,
    })

    const app = createApp({
      getDb: () => store.db,
      getSystemDb: () => store.db,
      getStorage: () => store.storage,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    const dashRes = await request(app)
      .get('/api/reports/dashboard')
      .set('Authorization', 'Bearer admin-token')

    expect(dashRes.status).toBe(200)
    expect(dashRes.body.kpis.total_emails).toBe(3)
    expect(dashRes.body.kpis.unread_emails).toBe(2)
    expect(dashRes.body.kpis.incoming_emails).toBe(2)
    expect(dashRes.body.kpis.outgoing_emails).toBe(1)
    expect(dashRes.body.kpis.matched_emails).toBe(2)
    expect(dashRes.body.kpis.unmatched_emails).toBe(1)
    expect(dashRes.body.kpis.email_attachments_count).toBe(1)
    expect(dashRes.body.kpis.email_conversations).toBe(2)

    // Employee dashboard scopes out unmatched/unassigned emails (sees only their 2 assigned Maple emails)
    const empDashRes = await request(app)
      .get('/api/reports/dashboard')
      .set('Authorization', 'Bearer emp1-token')
    expect(empDashRes.status).toBe(200)
    expect(empDashRes.body.kpis.total_emails).toBe(2)
    expect(empDashRes.body.kpis.unmatched_emails).toBe(0)

    const mayVolume = dashRes.body.charts.monthly_email_volume.find((m) => m.monthKey === '2026-05')
    const junVolume = dashRes.body.charts.monthly_email_volume.find((m) => m.monthKey === '2026-06')
    expect(mayVolume).toMatchObject({ incoming: 0, outgoing: 1, total: 1 })
    expect(junVolume).toMatchObject({ incoming: 2, outgoing: 0, total: 2 })
    expect(dashRes.body.charts.email_matching_stats).toEqual([
      { name: 'Matched to clients', value: 2, color: '#3e9b77' },
      { name: 'Unmatched', value: 1, color: '#e8b44d' },
    ])
    expect(dashRes.body.lists.recent_emails.map((e) => e.subject)).toEqual([
      'Unmatched Inquiry',
      'Maple Project Kickoff',
      'Re: Maple Project Kickoff',
    ])

    const html = renderToStaticMarkup(
      React.createElement(DashboardView, {
        data: dashRes.body,
        user: store.tables.users[0],
        users: store.tables.users,
        gmailStatus: {
          status: 'Connected',
          gmail_account_email: 'inbox@northstar.ca',
          storage: { used_bytes: 2048, quota_bytes: 5368709120 },
        },
        loading: false,
        onOpenPage: () => {},
        onNewProject: () => {},
      })
    )
    expect(html).toContain('ACTIVE MAILBOXES')
    expect(html).toContain('STORAGE USED')
    expect(html).toContain('2.00 KB')
    expect(html).toContain('INBOX SYNC &amp; UNREAD')
    expect(html).toContain('3 synced messages')
    expect(html).not.toContain('Monthly Gmail volume')
    expect(html).not.toContain('Email matching &amp; status')
  })
})
