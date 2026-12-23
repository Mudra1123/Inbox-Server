import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import request from 'supertest'
import { createApp } from '../server/app.js'
import {
  DEFAULT_MAILBOX_QUOTA_BYTES,
  MAX_MAIL_ATTACHMENT_BYTES,
} from '../server/services/mailServerService.js'

const USERS = {
  admin: {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'admin@tejaskpai.com',
    full_name: 'Company Admin',
    role: 'admin',
    job_title: 'Director',
    avatar_initials: 'CA',
    is_active: true,
  },
  emp1: {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'mudra@northstar.ca',
    full_name: 'Mudra Patel',
    role: 'employee',
    job_title: 'Account Specialist',
    avatar_initials: 'MP',
    is_active: true,
  },
  emp2: {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'aagam@northstar.ca',
    full_name: 'Aagam Shah',
    role: 'employee',
    job_title: 'Student Intern',
    avatar_initials: 'AS',
    is_active: true,
  },
  emp3: {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'dhruv@northstar.ca',
    full_name: 'Dhruv Verma',
    role: 'employee',
    job_title: 'Developer',
    avatar_initials: 'DV',
    is_active: true,
  },
  inactive: {
    id: '55555555-5555-4555-8555-555555555555',
    email: 'former@northstar.ca',
    full_name: 'Former User',
    role: 'employee',
    job_title: 'Alumni',
    avatar_initials: 'FU',
    is_active: false,
  },
}

/**
 * Stateful in-memory Supabase/PostgreSQL simulator enforcing Migration 011
 * schema invariants, triggers, RLS read checks, Storage, and quota RPCs.
 */
function createMailTestEnv(options = {}) {
  const tables = {
    users: Object.values(USERS).map((u) => ({ ...u })),
    mail_server_settings: [
      {
        id: crypto.randomUUID(),
        setting_key: 'default',
        default_domain: 'tejaskpai.com',
        default_quota_bytes: DEFAULT_MAILBOX_QUOTA_BYTES,
        transport_mode: 'internal_only',
        external_sending_enabled: false,
        external_receiving_enabled: false,
        allow_employee_external_send: false,
        inbound_routing_mode: 'disabled',
        tls_verified: false,
        connection_status: 'Internal Only',
      },
    ],
    internal_mailboxes: [],
    mail_messages: [],
    mail_message_bcc: [],
    mail_mailbox_items: [],
    mail_attachments: [],
    mail_storage_cleanup_queue: [],
    mail_deliveries: [],
    inbound_mail_events: [],
    mail_storage_reservations: [],
    mail_send_idempotency_keys: [],
    mail_rate_limit_hits: [],
    activity_logs: [],
  }

  const storageBlobs = new Map()
  let failNextStorageUpload = false
  let failNextStorageRemove = false
  let failNextPurge = false
  let failMidSendError = false
  let failSendQuotaCommit = false

  function computeMailboxMsgSet(mailboxId) {
    const set = new Set()
    for (const item of tables.mail_mailbox_items) {
      if (item.mailbox_id === mailboxId) set.add(item.message_id)
    }
    for (const msg of tables.mail_messages) {
      if (msg.sender_mailbox_id === mailboxId && msg.is_draft) set.add(msg.id)
    }
    return set
  }

  function computeMailboxCommitted(mailboxId) {
    const msgIds = computeMailboxMsgSet(mailboxId)
    let messageBytes = 0
    let attachmentBytes = 0
    for (const id of msgIds) {
      const m = tables.mail_messages.find((x) => x.id === id)
      if (m) messageBytes += Number(m.raw_size_bytes || 0)
      for (const a of tables.mail_attachments) {
        if (a.message_id === id) attachmentBytes += Number(a.size_bytes || 0)
      }
    }
    return { messageBytes, attachmentBytes }
  }

  function computeMessageBytes(mailboxId, messageId) {
    if (!mailboxId || !messageId) return 0
    const msgIds = computeMailboxMsgSet(mailboxId)
    if (!msgIds.has(messageId)) return 0
    const m = tables.mail_messages.find((x) => x.id === messageId)
    const msgBytes = Number(m?.raw_size_bytes || 0)
    const attBytes = tables.mail_attachments
      .filter((a) => a.message_id === messageId)
      .reduce((s, a) => s + Number(a.size_bytes || 0), 0)
    return msgBytes + attBytes
  }

  function activeReservedBytes(mailboxId, excludeResId = null) {
    const nowIso = new Date().toISOString()
    return tables.mail_storage_reservations
      .filter(
        (r) =>
          r.mailbox_id === mailboxId &&
          r.status === 'reserved' &&
          r.id !== excludeResId &&
          r.expires_at > nowIso
      )
      .reduce((s, r) => s + Number(r.reserved_bytes || 0), 0)
  }

  function applyMessageDeleteCascade(msgId) {
    const atts = tables.mail_attachments.filter((a) => a.message_id === msgId)
    for (const att of atts) {
      tables.mail_storage_cleanup_queue.push({
        id: crypto.randomUUID(),
        attachment_id: att.id,
        message_id: att.message_id,
        storage_bucket: att.storage_bucket,
        storage_path: att.storage_path,
        status: 'pending',
        attempts: 0,
        last_error: null,
        created_at: new Date().toISOString(),
        processed_at: null,
      })
    }
    tables.mail_attachments = tables.mail_attachments.filter((a) => a.message_id !== msgId)
    tables.mail_message_bcc = tables.mail_message_bcc.filter((b) => b.message_id !== msgId)
    tables.mail_deliveries = tables.mail_deliveries.filter((d) => d.message_id !== msgId)
    tables.mail_mailbox_items = tables.mail_mailbox_items.filter((i) => i.message_id !== msgId)
  }

  function canUserSelectRow(table, row, actor) {
    if (!actor) return true // service_role
    if (!actor.is_active) return false
    const isAdmin = actor.role === 'admin'
    if (table === 'users' || table === 'mail_server_settings') return true
    if (table === 'internal_mailboxes') return isAdmin || row.user_id === actor.id
    const myActiveMb = tables.internal_mailboxes.find(
      (m) => m.user_id === actor.id && m.status === 'active'
    )
    if (table === 'mail_mailbox_items') {
      return isAdmin || (myActiveMb && row.mailbox_id === myActiveMb.id)
    }
    if (table === 'mail_messages' || table === 'mail_attachments') {
      const msgId = table === 'mail_messages' ? row.id : row.message_id
      if (isAdmin) return true
      if (!myActiveMb) return false
      const hasItem = tables.mail_mailbox_items.some(
        (i) => i.mailbox_id === myActiveMb.id && i.message_id === msgId
      )
      const isOwnDraft = tables.mail_messages.some(
        (m) => m.id === msgId && m.is_draft && m.sender_mailbox_id === myActiveMb.id && m.sender_user_id === actor.id
      )
      return hasItem || isOwnDraft
    }
    if (table === 'mail_message_bcc' || table === 'mail_deliveries') {
      if (isAdmin) return true
      if (!myActiveMb) return false
      const msg = tables.mail_messages.find((m) => m.id === row.message_id)
      return Boolean(msg && msg.sender_user_id === actor.id && msg.sender_mailbox_id === myActiveMb.id)
    }
    return false
  }

  function makeDbClient(actor = null) {
    class QueryBuilder {
      constructor(table) {
        this.table = table
        this.op = 'select'
        this.filters = []
        this.payload = null
        this.expectSingle = null
        this.limitVal = null
        this.rangeBounds = null
        this.selectOptions = {}
        this.orderCol = null
        this.orderAsc = true
      }
      select(_cols = '*', opts = {}) { this.selectOptions = opts || {}; return this }
      insert(data) { this.op = 'insert'; this.payload = Array.isArray(data) ? data : [data]; return this }
      upsert(data) { this.op = 'upsert'; this.payload = Array.isArray(data) ? data : [data]; return this }
      update(data) { this.op = 'update'; this.payload = data; return this }
      delete() { this.op = 'delete'; return this }
      eq(col, val) { this.filters.push((r) => r[col] === val); return this }
      neq(col, val) { this.filters.push((r) => r[col] !== val); return this }
      lt(col, val) { this.filters.push((r) => r[col] < val); return this }
      in(col, vals) { this.filters.push((r) => Array.isArray(vals) && vals.includes(r[col])); return this }
      order(col, opts = {}) { this.orderCol = col; this.orderAsc = opts.ascending !== false; return this }
      limit(n) { this.limitVal = n; return this }
      range(from, to) { this.rangeBounds = [from, to]; return this }
      single() { this.expectSingle = 'single'; return this }
      maybeSingle() { this.expectSingle = 'maybe'; return this }

      async _exec() {
        const list = tables[this.table] || []
        if (this.op === 'insert' || this.op === 'upsert') {
          if (actor && this.op === 'insert' && ['mail_messages', 'mail_message_bcc', 'mail_attachments', 'mail_mailbox_items'].includes(this.table)) {
            return { data: null, error: { code: '42501', message: 'permission denied for table' } }
          }
          const created = []
          for (const raw of this.payload) {
            if (this.table === 'mail_messages') {
              const mb = tables.internal_mailboxes.find((m) => m.id === raw.sender_mailbox_id)
              if (!mb || mb.status !== 'active') {
                return { data: null, error: { code: '42501', message: 'Sender mailbox is not active' } }
              }
              raw.from_email = mb.email_address
              raw.from_name = mb.display_name
            }
            if (this.table === 'mail_mailbox_items') {
              const dup = list.find(
                (x) =>
                  x.mailbox_id === raw.mailbox_id &&
                  x.message_id === raw.message_id &&
                  x.recipient_role === raw.recipient_role
              )
              if (dup) {
                return { data: null, error: { code: '23505', message: 'duplicate key uq_mail_mailbox_item_role' } }
              }
            }
            if (this.table === 'mail_deliveries') {
              const dupKey = list.find((x) => x.idempotency_key === raw.idempotency_key)
              if (dupKey) {
                return { data: null, error: { code: '23505', message: 'duplicate idempotency_key' } }
              }
            }
            if (this.op === 'upsert' && this.table === 'mail_message_bcc') {
              const idx = list.findIndex((x) => x.message_id === raw.message_id)
              if (idx >= 0) {
                Object.assign(list[idx], raw, { updated_at: new Date().toISOString() })
                created.push({ ...list[idx] })
                continue
              }
            }
            const row = {
              id: raw.id || crypto.randomUUID(),
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              is_unread: false,
              is_starred: false,
              is_archived: false,
              deleted_at: null,
              ...raw,
            }
            list.push(row)
            created.push({ ...row })
          }
          return { data: this.expectSingle ? created[0] : created, error: null }
        }

        let matched = list.filter((r) => this.filters.every((f) => f(r)))
        if (this.op === 'select') {
          matched = matched.filter((r) => canUserSelectRow(this.table, r, actor))
        } else if (actor && this.table === 'mail_mailbox_items') {
          matched = matched.filter((r) => canUserSelectRow(this.table, r, actor))
        }

        if (this.op === 'delete') {
          if (actor && ['mail_messages', 'mail_attachments', 'mail_mailbox_items'].includes(this.table)) {
            return { data: null, error: { code: '42501', message: 'permission denied' } }
          }
          for (const m of matched) {
            if (this.table === 'mail_attachments') {
              tables.mail_storage_cleanup_queue.push({
                id: crypto.randomUUID(),
                attachment_id: m.id,
                message_id: m.message_id,
                storage_bucket: m.storage_bucket,
                storage_path: m.storage_path,
                status: 'pending',
                attempts: 0,
                last_error: null,
                created_at: new Date().toISOString(),
                processed_at: null,
              })
            } else if (this.table === 'mail_messages') {
              applyMessageDeleteCascade(m.id)
            }
          }
          tables[this.table] = list.filter((r) => !matched.includes(r))
          return { data: matched.map((r) => ({ ...r })), error: null }
        }

        if (this.op === 'update') {
          if (!matched.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
          const updated = matched.map((r) => {
            Object.assign(r, this.payload, { updated_at: new Date().toISOString() })
            return { ...r }
          })
          return { data: this.expectSingle ? updated[0] : updated, error: null }
        }

        let rows = matched.map((r) => ({ ...r }))
        if (this.orderCol) {
          rows.sort((a, b) => {
            const va = a[this.orderCol] ?? ''
            const vb = b[this.orderCol] ?? ''
            return this.orderAsc ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va))
          })
        }
        const totalCount = rows.length
        if (this.selectOptions?.head && this.selectOptions?.count === 'exact') {
          return { data: null, count: totalCount, error: null }
        }
        if (this.rangeBounds) {
          const [from, to] = this.rangeBounds
          rows = rows.slice(from, to + 1)
        } else if (this.limitVal !== null) {
          rows = rows.slice(0, this.limitVal)
        }
        if (this.expectSingle === 'single') {
          if (!rows.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
          return { data: rows[0], error: null }
        }
        if (this.expectSingle === 'maybe') {
          return { data: rows[0] || null, error: null }
        }
        return {
          data: rows,
          ...(this.selectOptions?.count === 'exact' ? { count: totalCount } : {}),
          error: null,
        }
      }

      then(resolve, reject) { return this._exec().then(resolve, reject) }
    }

    return {
      from(table) { return new QueryBuilder(table) },
      async rpc(fnName, args = {}) {
        if (fnName === 'list_active_mailbox_directory') {
          if (actor && !actor.is_active) {
            return { data: null, error: { code: '42501', message: 'Active user required' } }
          }
          return {
            data: tables.internal_mailboxes
              .filter((m) => m.status === 'active')
              .map((m) => ({
                id: m.id,
                display_name: m.display_name,
                email_address: m.email_address,
                account_type: m.account_type,
              })),
            error: null,
          }
        }
        if (fnName === 'get_mailbox_storage_usage') {
          const mb = tables.internal_mailboxes.find((m) => m.id === args.p_mailbox_id)
          if (!mb) return { data: null, error: { code: 'P0002', message: 'Mailbox not found' } }
          const { messageBytes, attachmentBytes } = computeMailboxCommitted(mb.id)
          const reservedBytes = activeReservedBytes(mb.id)
          const used = messageBytes + attachmentBytes + reservedBytes
          return {
            data: {
              mailbox_id: mb.id,
              status: mb.status,
              quota_bytes: mb.quota_bytes,
              message_bytes: messageBytes,
              attachment_bytes: attachmentBytes,
              reserved_bytes: reservedBytes,
              used_bytes: used,
              available_bytes: Math.max(0, mb.quota_bytes - used),
              percent_used: mb.quota_bytes > 0 ? Math.min(100, Math.round((used / mb.quota_bytes) * 10000) / 100) : 0,
            },
            error: null,
          }
        }
        if (fnName === 'get_mail_server_storage_summary') {
          const active = tables.internal_mailboxes.filter((m) => m.status === 'active')
          const allocated = active.reduce((s, m) => s + Number(m.quota_bytes || 0), 0)
          let totalUsed = 0
          for (const mb of active) {
            const { messageBytes, attachmentBytes } = computeMailboxCommitted(mb.id)
            totalUsed += messageBytes + attachmentBytes + activeReservedBytes(mb.id)
          }
          return {
            data: {
              active_mailboxes: active.length,
              total_mailboxes: tables.internal_mailboxes.length,
              total_allocated_bytes: allocated,
              total_used_bytes: totalUsed,
              total_available_bytes: Math.max(0, allocated - totalUsed),
            },
            error: null,
          }
        }
        if (fnName === 'reserve_mailbox_storage_quota') {
          const mb = tables.internal_mailboxes.find((m) => m.id === args.p_mailbox_id)
          if (!mb) return { data: { allowed: false, error: 'Mailbox not found' }, error: null }
          if (mb.status !== 'active') {
            return { data: { allowed: false, error: 'Mailbox is not active', status: mb.status }, error: null }
          }
          const { messageBytes, attachmentBytes } = computeMailboxCommitted(mb.id)
          const reservedBytes = activeReservedBytes(mb.id)
          const used = messageBytes + attachmentBytes + reservedBytes
          const required = Math.max(0, Number(args.p_bytes || 0))
          if (used + required > mb.quota_bytes) {
            return {
              data: {
                allowed: false,
                reservation_id: null,
                mailbox_id: mb.id,
                used_bytes: used,
                quota_bytes: mb.quota_bytes,
                available_bytes: Math.max(0, mb.quota_bytes - used),
                requested_bytes: required,
              },
              error: null,
            }
          }
          const baseline = computeMessageBytes(mb.id, args.p_message_id || null)
          const row = {
            id: crypto.randomUUID(),
            mailbox_id: mb.id,
            message_id: args.p_message_id || null,
            baseline_bytes: baseline,
            reserved_bytes: required,
            actual_bytes: null,
            status: 'reserved',
            expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          }
          tables.mail_storage_reservations.push(row)
          return {
            data: {
              allowed: true,
              reservation_id: row.id,
              mailbox_id: mb.id,
              baseline_bytes: baseline,
              used_bytes: used + required,
              quota_bytes: mb.quota_bytes,
              available_bytes: Math.max(0, mb.quota_bytes - (used + required)),
              requested_bytes: required,
            },
            error: null,
          }
        }
        if (fnName === 'commit_mailbox_storage_reservation') {
          const resRow = tables.mail_storage_reservations.find((r) => r.id === args.p_reservation_id)
          if (!resRow || resRow.status !== 'reserved') {
            return { data: null, error: { code: 'P0001', message: 'Reservation cannot be committed' } }
          }
          const actual = Math.max(0, Number(args.p_actual_bytes || 0))
          if (actual > resRow.reserved_bytes) {
            return { data: null, error: { code: 'P0001', message: 'Actual size exceeds reserved quota' } }
          }
          const mb = tables.internal_mailboxes.find((m) => m.id === resRow.mailbox_id)
          const { messageBytes, attachmentBytes } = computeMailboxCommitted(mb.id)
          const otherReserved = activeReservedBytes(mb.id, resRow.id)
          const targetMsgId = resRow.message_id || args.p_message_id || null
          const currentForMsg = computeMessageBytes(mb.id, targetMsgId)
          const recordedDelta = Math.max(0, currentForMsg - Number(resRow.baseline_bytes || 0))
          const unrecordedActual = Math.max(0, actual - recordedDelta)
          if (messageBytes + attachmentBytes + otherReserved + unrecordedActual > mb.quota_bytes) {
            return { data: null, error: { code: 'P0001', message: 'Mailbox quota exceeded on commit' } }
          }
          resRow.status = 'committed'
          resRow.actual_bytes = actual
          if (!resRow.message_id && targetMsgId) resRow.message_id = targetMsgId
          return { data: null, error: null }
        }
        if (fnName === 'release_mailbox_storage_reservation') {
          const resRow = tables.mail_storage_reservations.find((r) => r.id === args.p_reservation_id)
          if (resRow && resRow.status === 'reserved') resRow.status = 'released'
          return { data: null, error: null }
        }
        if (fnName === 'get_mailbox_storage_object_info') {
          const objName = String(args.p_object_name || '')
          const buf = storageBlobs.get(`mailbox-attachments/${objName}`)
          if (!buf) return { data: { exists: false }, error: null }
          return {
            data: { exists: true, size_bytes: buf.length, mime_type: 'application/octet-stream' },
            error: null,
          }
        }
        if (fnName === 'check_mail_rate_limit') {
          const nowMs = Date.now()
          const windowMs = Math.max(1, Number(args.p_window_seconds || 60)) * 1000
          const maxReq = Math.max(1, Number(args.p_max_requests || 60))
          let row = tables.mail_rate_limit_hits.find((r) => r.bucket_key === args.p_bucket_key)
          if (!row) {
            row = { bucket_key: args.p_bucket_key, window_started_ms: nowMs, request_count: 1 }
            tables.mail_rate_limit_hits.push(row)
          } else if (nowMs - row.window_started_ms >= windowMs) {
            row.window_started_ms = nowMs
            row.request_count = 1
          } else {
            row.request_count += 1
          }
          if (row.request_count > maxReq) {
            const retrySec = Math.max(1, Math.ceil((row.window_started_ms + windowMs - nowMs) / 1000))
            return {
              data: { allowed: false, count: row.request_count, limit: maxReq, retry_after_seconds: retrySec },
              error: null,
            }
          }
          return { data: { allowed: true, count: row.request_count, limit: maxReq, retry_after_seconds: 0 }, error: null }
        }
        if (fnName === 'purge_mailbox_item_and_orphan_message') {
          if (failNextPurge) {
            failNextPurge = false
            return { data: null, error: { code: 'XX000', message: 'Simulated transient database purge error' } }
          }
          const byMsg = Boolean(args.p_by_message_id)
          let item = tables.mail_mailbox_items.find((i) =>
            byMsg
              ? i.mailbox_id === args.p_mailbox_id && i.message_id === args.p_target_id && i.recipient_role === 'draft'
              : i.mailbox_id === args.p_mailbox_id && i.id === args.p_target_id
          )
          if (!item) {
            if (byMsg) {
              const draft = tables.mail_messages.find(
                (m) => m.id === args.p_target_id && m.sender_mailbox_id === args.p_mailbox_id && m.is_draft
              )
              if (draft) {
                const cleanupPaths = tables.mail_attachments
                  .filter((a) => a.message_id === draft.id)
                  .map((a) => a.storage_path)
                applyMessageDeleteCascade(draft.id)
                tables.mail_messages = tables.mail_messages.filter((m) => m.id !== draft.id)
                return {
                  data: { deleted: true, id: null, message_id: draft.id, purged_message: true, cleanup_paths: cleanupPaths },
                  error: null,
                }
              }
            }
            return { data: null, error: { code: 'P0002', message: 'Mailbox item not found' } }
          }
          if (!['Drafts', 'Trash'].includes(item.folder)) {
            return { data: null, error: { code: '23514', message: 'Move the message to Trash before permanently deleting it' } }
          }
          if (byMsg && item.recipient_role !== 'draft') {
            return { data: null, error: { code: '23514', message: 'Only unsent drafts can be deleted via the draft endpoint' } }
          }
          tables.mail_mailbox_items = tables.mail_mailbox_items.filter((i) => i.id !== item.id)
          const remaining = tables.mail_mailbox_items.some((i) => i.message_id === item.message_id)
          let purged = false
          let cleanupPaths = []
          if (!remaining) {
            cleanupPaths = tables.mail_attachments
              .filter((a) => a.message_id === item.message_id)
              .map((a) => a.storage_path)
            applyMessageDeleteCascade(item.message_id)
            tables.mail_messages = tables.mail_messages.filter((m) => m.id !== item.message_id)
            purged = true
          }
          return {
            data: { deleted: true, id: item.id, message_id: item.message_id, purged_message: purged, cleanup_paths: cleanupPaths },
            error: null,
          }
        }
        if (fnName === 'send_internal_mail_atomic') {
          const snapshot = {
            mail_messages: tables.mail_messages.map((x) => ({ ...x })),
            mail_message_bcc: tables.mail_message_bcc.map((x) => ({ ...x })),
            mail_mailbox_items: tables.mail_mailbox_items.map((x) => ({ ...x })),
            mail_deliveries: tables.mail_deliveries.map((x) => ({ ...x })),
            mail_send_idempotency_keys: tables.mail_send_idempotency_keys.map((x) => ({ ...x })),
          }
          const rollback = () => {
            tables.mail_messages = snapshot.mail_messages
            tables.mail_message_bcc = snapshot.mail_message_bcc
            tables.mail_mailbox_items = snapshot.mail_mailbox_items
            tables.mail_deliveries = snapshot.mail_deliveries
            tables.mail_send_idempotency_keys = snapshot.mail_send_idempotency_keys
          }
          try {
            const rawIdem = String(args.p_client_request_id || '').trim()
            const idemKey = rawIdem ? `req:${args.p_sender_mailbox_id}:${rawIdem}` : null
            if (idemKey) {
              if (tables.mail_send_idempotency_keys.some((k) => k.idempotency_key === idemKey)) {
                return { data: null, error: { code: '23505', message: 'Duplicate send prevented for this client_request_id' } }
              }
              tables.mail_send_idempotency_keys.push({
                idempotency_key: idemKey,
                sender_mailbox_id: args.p_sender_mailbox_id,
                message_id: null,
                status: 'processing',
              })
            }

            const senderMb = tables.internal_mailboxes.find((m) => m.id === args.p_sender_mailbox_id)
            if (!senderMb) throw { code: 'P0002', message: 'Sender mailbox not found' }
            if (senderMb.user_id !== args.p_sender_user_id) throw { code: '42501', message: 'Caller does not own sender mailbox' }
            if (senderMb.status !== 'active') throw { code: '42501', message: `Sender mailbox is ${senderMb.status}` }

            const settings = tables.mail_server_settings[0]
            const domain = String(settings.default_domain || 'tejaskpai.com').toLowerCase()
            let draft = null
            let existingAttBytes = 0
            let threadId = crypto.randomUUID()
            let parentId = null

            if (args.p_draft_message_id) {
              draft = tables.mail_messages.find((m) => m.id === args.p_draft_message_id)
              if (!draft) throw { code: 'P0002', message: 'Draft message not found' }
              if (draft.sender_mailbox_id !== senderMb.id || draft.sender_user_id !== args.p_sender_user_id) {
                throw { code: '42501', message: 'Not authorized to send this draft' }
              }
              if (!draft.is_draft) throw { code: '23505', message: 'This draft has already been sent' }
              existingAttBytes = tables.mail_attachments
                .filter((a) => a.message_id === draft.id)
                .reduce((s, a) => s + Number(a.size_bytes || 0), 0)
              threadId = draft.thread_id
              parentId = draft.parent_message_id
            } else if (args.p_parent_message_id) {
              const hasParent = tables.mail_mailbox_items.some(
                (i) => i.mailbox_id === senderMb.id && i.message_id === args.p_parent_message_id
              )
              if (!hasParent) throw { code: '42501', message: 'Not authorized to reply to or forward this message' }
              const pMsg = tables.mail_messages.find((m) => m.id === args.p_parent_message_id)
              if (!pMsg) throw { code: 'P0002', message: 'Parent message not found' }
              parentId = pMsg.id
              threadId = pMsg.thread_id
            }

            const dedup = new Map()
            for (const e of args.p_to_emails || []) {
              const clean = String(e).trim().toLowerCase()
              if (clean && !dedup.has(clean)) dedup.set(clean, 'to')
            }
            for (const e of args.p_cc_emails || []) {
              const clean = String(e).trim().toLowerCase()
              if (clean && !dedup.has(clean)) dedup.set(clean, 'cc')
            }
            for (const e of args.p_bcc_emails || []) {
              const clean = String(e).trim().toLowerCase()
              if (clean && !dedup.has(clean)) dedup.set(clean, 'bcc')
            }
            if (dedup.size === 0) throw { code: '22023', message: 'At least one recipient required' }

            const resolved = []
            for (const [email, role] of dedup.entries()) {
              if (!settings.external_sending_enabled && !email.endsWith(`@${domain}`)) {
                throw { code: '42501', message: `External sending is disabled (${email})` }
              }
              const target = tables.internal_mailboxes.find((m) => m.email_address.toLowerCase() === email)
              if (!target) throw { code: 'P0002', message: `Unprovisioned internal recipient: ${email}` }
              if (target.status !== 'active') throw { code: '42501', message: `Cannot deliver to ${target.status} mailbox: ${email}` }
              resolved.push({ email, role, mailbox: target })
            }

            const bodyText = String(args.p_body_text || '')
            const bodyHtml = args.p_body_html ?? null
            const rawSize = Math.max(0, Buffer.byteLength(bodyText, 'utf8') + (bodyHtml ? Buffer.byteLength(bodyHtml, 'utf8') : 0))
            const totalPayload = rawSize + existingAttBytes
            const senderDelta = draft ? Math.max(0, rawSize - Number(draft.raw_size_bytes || 0)) : rawSize

            const lockIds = [...new Set([senderMb.id, ...resolved.map((r) => r.mailbox.id)])].sort()
            for (const mbId of lockIds) {
              const mb = tables.internal_mailboxes.find((m) => m.id === mbId)
              const { messageBytes, attachmentBytes } = computeMailboxCommitted(mbId)
              const resBytes = activeReservedBytes(mbId)
              const needed = mbId === senderMb.id ? senderDelta : totalPayload
              if (needed > 0 && messageBytes + attachmentBytes + resBytes + needed > mb.quota_bytes) {
                throw { code: 'P0001', message: `Mailbox storage quota exceeded for ${mb.email_address}` }
              }
            }

            const nowIso = new Date().toISOString()
            let msgRow
            if (draft) {
              Object.assign(draft, {
                from_name: senderMb.display_name,
                from_email: senderMb.email_address,
                to_emails: [...(args.p_to_emails || [])],
                cc_emails: [...(args.p_cc_emails || [])],
                subject: args.p_subject || '(No subject)',
                snippet: args.p_snippet || '',
                body_text: bodyText,
                body_html: bodyHtml,
                raw_size_bytes: rawSize,
                status: 'sent',
                is_draft: false,
                sent_at: nowIso,
                updated_at: nowIso,
              })
              msgRow = { ...draft }
              tables.mail_mailbox_items = tables.mail_mailbox_items.filter(
                (i) => !(i.mailbox_id === senderMb.id && i.message_id === draft.id && i.recipient_role === 'draft')
              )
            } else {
              msgRow = {
                id: crypto.randomUUID(),
                thread_id: threadId,
                parent_message_id: parentId,
                sender_mailbox_id: senderMb.id,
                sender_user_id: args.p_sender_user_id,
                from_name: senderMb.display_name,
                from_email: senderMb.email_address,
                to_emails: [...(args.p_to_emails || [])],
                cc_emails: [...(args.p_cc_emails || [])],
                subject: args.p_subject || '(No subject)',
                snippet: args.p_snippet || '',
                body_text: bodyText,
                body_html: bodyHtml,
                raw_size_bytes: rawSize,
                source_channel: 'internal',
                status: 'sent',
                is_draft: false,
                sent_at: nowIso,
                created_at: nowIso,
                updated_at: nowIso,
              }
              tables.mail_messages.push(msgRow)
            }

            // Simulated mid-transaction failure after draft conversion (tests atomicity / H-2)
            if (failMidSendError) {
              failMidSendError = false
              throw { code: 'XX000', message: 'Simulated mid-transaction recipient delivery failure' }
            }

            const existingBccIdx = tables.mail_message_bcc.findIndex((b) => b.message_id === msgRow.id)
            if (existingBccIdx >= 0) {
              tables.mail_message_bcc[existingBccIdx].bcc_emails = [...(args.p_bcc_emails || [])]
            } else if ((args.p_bcc_emails || []).length > 0) {
              tables.mail_message_bcc.push({ message_id: msgRow.id, bcc_emails: [...args.p_bcc_emails] })
            }

            const sentItem = {
              id: crypto.randomUUID(),
              mailbox_id: senderMb.id,
              message_id: msgRow.id,
              folder: 'Sent',
              recipient_role: 'sender',
              is_unread: false,
              is_starred: false,
              is_archived: false,
              deleted_at: null,
              created_at: nowIso,
              updated_at: nowIso,
            }
            tables.mail_mailbox_items.push(sentItem)

            const deliveries = []
            for (const r of resolved) {
              tables.mail_mailbox_items.push({
                id: crypto.randomUUID(),
                mailbox_id: r.mailbox.id,
                message_id: msgRow.id,
                folder: 'Inbox',
                recipient_role: r.role,
                is_unread: true,
                is_starred: false,
                is_archived: false,
                deleted_at: null,
                created_at: nowIso,
                updated_at: nowIso,
              })
              const delRow = {
                id: crypto.randomUUID(),
                message_id: msgRow.id,
                recipient_mailbox_id: r.mailbox.id,
                recipient_email: r.email,
                delivery_scope: 'internal',
                delivery_channel: 'internal_portal',
                idempotency_key: `internal:${msgRow.id}:${r.mailbox.id}`,
                status: 'sent',
                attempts: 1,
                delivered_at: nowIso,
              }
              tables.mail_deliveries.push(delRow)
              deliveries.push({
                id: delRow.id,
                recipient_email: delRow.recipient_email,
                delivery_scope: delRow.delivery_scope,
                delivery_channel: delRow.delivery_channel,
                status: delRow.status,
                delivered_at: delRow.delivered_at,
              })
            }

            if (failSendQuotaCommit) {
              failSendQuotaCommit = false
              throw { code: 'P0001', message: 'Simulated quota commit failure during send' }
            }

            if (idemKey) {
              const kRow = tables.mail_send_idempotency_keys.find((k) => k.idempotency_key === idemKey)
              if (kRow) {
                kRow.message_id = msgRow.id
                kRow.status = 'completed'
              }
            }

            return { data: { message: msgRow, sent_item: sentItem, deliveries }, error: null }
          } catch (rpcErr) {
            rollback()
            return { data: null, error: rpcErr }
          }
        }
        return { data: null, error: { message: `Unknown RPC: ${fnName}` } }
      },
    }
  }

  const storage = {
    from(bucket) {
      return {
        async upload(storagePath, buffer) {
          if (failNextStorageUpload) {
            failNextStorageUpload = false
            return { data: null, error: { message: 'Simulated storage upload outage' } }
          }
          storageBlobs.set(`${bucket}/${storagePath}`, Buffer.from(buffer))
          return { data: { path: storagePath }, error: null }
        },
        async remove(paths) {
          if (failNextStorageRemove) {
            failNextStorageRemove = false
            return { data: null, error: { message: 'Simulated storage remove error' } }
          }
          for (const p of paths || []) {
            storageBlobs.delete(`${bucket}/${p}`)
          }
          return { data: paths, error: null }
        },
        async createSignedUrl(storagePath) {
          return {
            data: { signedUrl: `https://storage.local/${bucket}/${encodeURIComponent(storagePath)}?token=signed` },
            error: null,
          }
        },
        async createSignedUploadUrl(storagePath) {
          return {
            data: {
              signedUrl: `https://storage.local/upload/${bucket}/${encodeURIComponent(storagePath)}?token=upload-tok`,
              token: 'upload-tok',
              path: storagePath,
            },
            error: null,
          }
        },
      }
    },
  }

  const systemDb = makeDbClient(null)
  const dbByToken = {
    'tok-admin': makeDbClient(USERS.admin),
    'tok-emp1': makeDbClient(USERS.emp1),
    'tok-emp2': makeDbClient(USERS.emp2),
    'tok-emp3': makeDbClient(USERS.emp3),
    'tok-inactive': makeDbClient(USERS.inactive),
  }

  const makeExpressApp = (rateLimitsOverride) =>
    createApp({
      getDb: (token) => dbByToken[`tok-${token}`] || makeDbClient(USERS[token]) || systemDb,
      getSystemDb: () => systemDb,
      getStorage: () => storage,
      verifyToken: async (token) => {
        const user = USERS[token]
        return user ? { id: user.id, email: user.email } : null
      },
      mailRateLimits: rateLimitsOverride ?? options.mailRateLimits,
    })

  const app = makeExpressApp()

  return {
    app,
    makeSiblingApp: (rateLimitsOverride) => makeExpressApp(rateLimitsOverride),
    makeDbClient,
    systemDb,
    tables,
    storageBlobs,
    setFailNextStorageUpload: (v) => { failNextStorageUpload = v },
    setFailNextStorageRemove: (v) => { failNextStorageRemove = v },
    setFailNextPurge: (v) => { failNextPurge = v },
    setFailMidSendError: (v) => { failMidSendError = v },
    setFailSendQuotaCommit: (v) => { failSendQuotaCommit = v },
  }
}

describe('Phase B: Internal Mail Server Manager Backend API', () => {
  it('enforces auth, admin vs employee authorization, @tejaskpai.com domain locking, and mailbox lifecycle', async () => {
    const { app, tables } = createMailTestEnv()

    const unauth = await request(app).get('/api/mail/mailbox')
    expect(unauth.status).toBe(401)

    const inactive = await request(app)
      .get('/api/mail/mailbox')
      .set('Authorization', 'Bearer inactive')
    expect(inactive.status).toBe(403)

    // Employees are rejected from admin mailbox management endpoints
    const empOverview = await request(app)
      .get('/api/mail/admin/overview')
      .set('Authorization', 'Bearer emp1')
    expect(empOverview.status).toBe(403)

    const empProvision = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer emp1')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra' })
    expect(empProvision.status).toBe(403)

    // Reject arbitrary domain, inactive user, or admin account_type on employee
    const badDomain = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra', domain: 'gmail.com' })
    expect(badDomain.status).toBe(400)

    const badLocalWithAt = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra@evil.com' })
    expect(badLocalWithAt.status).toBe(400)

    const inactiveTarget = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.inactive.id, local_part: 'former' })
    expect(inactiveTarget.status).toBe(400)

    const wrongType = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra', account_type: 'admin' })
    expect(wrongType.status).toBe(400)

    // Admin provisions admin, employee, and student mailboxes on @tejaskpai.com
    const pAdmin = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.admin.id, local_part: 'mentor' })
    expect(pAdmin.status).toBe(201)
    expect(pAdmin.body.mailbox.email_address).toBe('mentor@tejaskpai.com')
    expect(pAdmin.body.mailbox.account_type).toBe('admin')
    expect(pAdmin.body.mailbox.quota_bytes).toBe(DEFAULT_MAILBOX_QUOTA_BYTES)

    const pEmp1 = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra', account_type: 'employee' })
    expect(pEmp1.status).toBe(201)
    expect(pEmp1.body.mailbox.email_address).toBe('mudra@tejaskpai.com')

    const pEmp2 = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp2.id, local_part: 'aagam', account_type: 'student' })
    expect(pEmp2.status).toBe(201)
    expect(pEmp2.body.mailbox.email_address).toBe('aagam@tejaskpai.com')
    expect(pEmp2.body.mailbox.account_type).toBe('student')

    // Admin suspends, reactivates, changes quota, and views summary
    const suspendRes = await request(app)
      .patch(`/api/mail/admin/mailboxes/${pEmp2.body.mailbox.id}/status`)
      .set('Authorization', 'Bearer admin')
      .send({ status: 'suspended' })
    expect(suspendRes.status).toBe(200)
    expect(suspendRes.body.mailbox.status).toBe('suspended')

    // Suspended mailbox cannot use messages API
    const suspendedList = await request(app)
      .get('/api/mail/messages')
      .set('Authorization', 'Bearer emp2')
    expect(suspendedList.status).toBe(403)

    const reactivateRes = await request(app)
      .patch(`/api/mail/admin/mailboxes/${pEmp2.body.mailbox.id}/status`)
      .set('Authorization', 'Bearer admin')
      .send({ status: 'active' })
    expect(reactivateRes.status).toBe(200)
    expect(reactivateRes.body.mailbox.status).toBe('active')

    const quotaRes = await request(app)
      .patch(`/api/mail/admin/mailboxes/${pEmp1.body.mailbox.id}/quota`)
      .set('Authorization', 'Bearer admin')
      .send({ quota_bytes: 2 * 1024 * 1024 * 1024 })
    expect(quotaRes.status).toBe(200)
    expect(quotaRes.body.mailbox.quota_bytes).toBe(2 * 1024 * 1024 * 1024)

    const overview = await request(app)
      .get('/api/mail/admin/overview')
      .set('Authorization', 'Bearer admin')
    expect(overview.status).toBe(200)
    expect(overview.body.settings.default_domain).toBe('tejaskpai.com')
    expect(overview.body.settings.external_sending_enabled).toBe(false)
    expect(overview.body.summary.active_mailboxes).toBe(3)
    expect(overview.body.summary.total_allocated_bytes).toBe(12 * 1024 * 1024 * 1024)
    expect(tables.activity_logs.length).toBeGreaterThanOrEqual(6)

    // Directory search exposes only non-sensitive active fields
    const dirRes = await request(app)
      .get('/api/mail/directory?search=tejaskpai.com')
      .set('Authorization', 'Bearer emp1')
    expect(dirRes.status).toBe(200)
    expect(dirRes.body.mailboxes).toHaveLength(3)
    expect(dirRes.body.mailboxes[0]).not.toHaveProperty('quota_bytes')
    expect(dirRes.body.mailboxes[0]).not.toHaveProperty('user_id')
  })

  it('prevents sender spoofing, enforces internal delivery, BCC confidentiality, and recipient validation', async () => {
    const { app } = createMailTestEnv()

    for (const [user, localPart] of [
      [USERS.admin, 'mentor'],
      [USERS.emp1, 'mudra'],
      [USERS.emp2, 'aagam'],
      [USERS.emp3, 'dhruv'],
    ]) {
      await request(app)
        .post('/api/mail/admin/mailboxes')
        .set('Authorization', 'Bearer admin')
        .send({ user_id: user.id, local_part: localPart })
    }

    // Suspend emp3 to verify recipient rejection
    const adminOver = await request(app)
      .get('/api/mail/admin/overview')
      .set('Authorization', 'Bearer admin')
    const emp3Mailbox = adminOver.body.mailboxes.find((m) => m.email_address === 'dhruv@tejaskpai.com')
    await request(app)
      .patch(`/api/mail/admin/mailboxes/${emp3Mailbox.id}/status`)
      .set('Authorization', 'Bearer admin')
      .send({ status: 'suspended' })

    // Reject external recipient while external sending is disabled
    const extSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({
        to_emails: ['client@gmail.com'],
        subject: 'External test',
        body_text: 'Hello',
      })
    expect(extSend.status).toBe(403)

    // Reject suspended recipient
    const suspSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({
        to_emails: ['dhruv@tejaskpai.com'],
        subject: 'Suspended test',
        body_text: 'Hello',
      })
    expect(suspSend.status).toBe(400)

    // Reject unprovisioned internal address
    const missingSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({
        to_emails: ['nobody@tejaskpai.com'],
        subject: 'Unknown user',
        body_text: 'Hello',
      })
    expect(missingSend.status).toBe(400)

    // Employee attempts sender spoofing + tampered raw_size_bytes: server overwrites from active mailbox
    const sendRes = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({
        from_email: 'mentor@tejaskpai.com',
        from_name: 'Fake Mentor',
        sender_mailbox_id: emp3Mailbox.id,
        sender_user_id: USERS.admin.id,
        raw_size_bytes: 0,
        to_emails: ['mentor@tejaskpai.com'],
        cc_emails: ['aagam@tejaskpai.com', 'mentor@tejaskpai.com'], // duplicate mentor across To/CC deduplicated
        bcc_emails: ['aagam@tejaskpai.com'],
        subject: 'Project kickoff',
        body_text: 'Internal sprint plan',
      })
    expect(sendRes.status).toBe(201)
    expect(sendRes.body.message.from_email).toBe('mudra@tejaskpai.com')
    expect(sendRes.body.message.from_name).toBe('Mudra Patel')
    expect(sendRes.body.message.raw_size_bytes).toBe(Buffer.byteLength('Internal sprint plan', 'utf8'))
    expect(sendRes.body.sent_item.folder).toBe('Sent')
    // Unique recipients: mentor (to) and aagam (cc; deduplicated once)
    expect(sendRes.body.deliveries).toHaveLength(2)

    // Separate BCC confidential test with explicit BCC recipient (aagam as To, mentor as BCC)
    const bccSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({
        to_emails: ['aagam@tejaskpai.com'],
        bcc_emails: ['mentor@tejaskpai.com'],
        subject: 'Secret BCC check',
        body_text: 'Confidential note',
      })
    expect(bccSend.status).toBe(201)
    const bccMsgId = bccSend.body.message.id

    // Sender sees bcc_emails in Sent
    const senderSent = await request(app)
      .get('/api/mail/messages?folder=Sent')
      .set('Authorization', 'Bearer emp1')
    const sentEntry = senderSent.body.items.find((i) => i.message_id === bccMsgId)
    expect(sentEntry.message.bcc_emails).toEqual(['mentor@tejaskpai.com'])

    // To recipient does NOT receive bcc_emails in list or detail
    const aagamInbox = await request(app)
      .get('/api/mail/messages?folder=Inbox')
      .set('Authorization', 'Bearer emp2')
    const aagamEntry = aagamInbox.body.items.find((i) => i.message_id === bccMsgId)
    expect(aagamEntry.message.bcc_emails).toBeUndefined()

    const aagamDetail = await request(app)
      .get(`/api/mail/messages/${aagamEntry.id}`)
      .set('Authorization', 'Bearer emp2')
    expect(aagamDetail.status).toBe(200)
    expect(aagamDetail.body.item.message.bcc_emails).toBeUndefined()

    // Admin's mailbox received its own BCC Inbox item (role='bcc'), and another employee cannot access it
    const adminInbox = await request(app)
      .get('/api/mail/messages?folder=Inbox')
      .set('Authorization', 'Bearer admin')
    const adminBccItem = adminInbox.body.items.find((i) => i.message_id === bccMsgId)
    expect(adminBccItem.recipient_role).toBe('bcc')

    // Reply works for authorized recipient and blocks unauthorized parent_message_id
    const replyRes = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp2')
      .send({
        to_emails: ['mudra@tejaskpai.com'],
        subject: 'Re: Secret BCC check',
        body_text: 'Got it!',
        parent_message_id: bccMsgId,
      })
    expect(replyRes.status).toBe(201)
    expect(replyRes.body.message.thread_id).toBe(bccSend.body.message.thread_id)

    // Emp1 cannot reply to an admin-only draft or another user's private message
    const emp2OnlyDraft = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp2')
      .send({ subject: 'Private draft', body_text: 'Secret' })
    const hijackReply = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({
        to_emails: ['aagam@tejaskpai.com'],
        subject: 'Hijack attempt',
        body_text: 'Nope',
        parent_message_id: emp2OnlyDraft.body.draft.id,
      })
    expect(hijackReply.status).toBe(403)
  })

  it('prevents duplicate delivery via draft claim and client_request_id, and supports full folder actions', async () => {
    const { app, tables } = createMailTestEnv()

    for (const [user, localPart] of [
      [USERS.emp1, 'mudra'],
      [USERS.emp2, 'aagam'],
    ]) {
      await request(app)
        .post('/api/mail/admin/mailboxes')
        .set('Authorization', 'Bearer admin')
        .send({ user_id: user.id, local_part: localPart })
    }

    // Create draft, edit draft, then send draft
    const draftCreate = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Draft v1', body_text: 'Short' })
    expect(draftCreate.status).toBe(201)
    const draftId = draftCreate.body.draft.id

    const draftUpdate = await request(app)
      .put(`/api/mail/drafts/${draftId}`)
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Draft v2', body_text: 'Updated draft body text' })
    expect(draftUpdate.status).toBe(200)
    expect(draftUpdate.body.draft.subject).toBe('Draft v2')

    const sendDraft1 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ draft_message_id: draftId })
    expect(sendDraft1.status).toBe(201)

    // Second send of same draft is blocked with 409
    const sendDraft2 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ draft_message_id: draftId })
    expect(sendDraft2.status).toBe(409)

    // Duplicate client_request_id blocked
    const idem1 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .set('X-Idempotency-Key', 'retry-key-001')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Idem', body_text: 'Once' })
    expect(idem1.status).toBe(201)

    const idem2 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .set('X-Idempotency-Key', 'retry-key-001')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Idem', body_text: 'Once' })
    expect(idem2.status).toBe(409)

    // Mailbox folder operations for emp2: star, mark read, archive, trash, restore, delete permanently
    const inboxRes = await request(app)
      .get('/api/mail/messages?folder=Inbox')
      .set('Authorization', 'Bearer emp2')
    const item = inboxRes.body.items[0]
    expect(item.is_unread).toBe(true)

    const markReadStar = await request(app)
      .patch(`/api/mail/messages/${item.id}/state`)
      .set('Authorization', 'Bearer emp2')
      .send({ is_unread: false, is_starred: true, is_archived: true })
    expect(markReadStar.status).toBe(200)
    expect(markReadStar.body.item.is_unread).toBe(false)
    expect(markReadStar.body.item.is_starred).toBe(true)
    expect(markReadStar.body.item.is_archived).toBe(true)

    const trashRes = await request(app)
      .patch(`/api/mail/messages/${item.id}/state`)
      .set('Authorization', 'Bearer emp2')
      .send({ folder: 'Trash' })
    expect(trashRes.status).toBe(200)
    expect(trashRes.body.item.folder).toBe('Trash')
    expect(trashRes.body.item.deleted_at).toBeTruthy()

    // Emp1 cannot touch emp2's item
    const crossAccess = await request(app)
      .patch(`/api/mail/messages/${item.id}/state`)
      .set('Authorization', 'Bearer emp1')
      .send({ is_starred: false })
    expect(crossAccess.status).toBe(404)

    const restoreRes = await request(app)
      .patch(`/api/mail/messages/${item.id}/state`)
      .set('Authorization', 'Bearer emp2')
      .send({ restore: true })
    expect(restoreRes.status).toBe(200)
    expect(restoreRes.body.item.folder).toBe('Inbox')

    // Permanent delete blocked until moved to Trash
    const earlyDelete = await request(app)
      .delete(`/api/mail/messages/${item.id}`)
      .set('Authorization', 'Bearer emp2')
    expect(earlyDelete.status).toBe(400)

    await request(app)
      .patch(`/api/mail/messages/${item.id}/state`)
      .set('Authorization', 'Bearer emp2')
      .send({ folder: 'Trash' })
    const permDelete = await request(app)
      .delete(`/api/mail/messages/${item.id}`)
      .set('Authorization', 'Bearer emp2')
    expect(permDelete.status).toBe(200)
    expect(tables.mail_mailbox_items.some((i) => i.id === item.id)).toBe(false)
  })

  it('enforces attachment size/quota reservations, failure rollback, signed downloads, and storage cleanup queue', async () => {
    const { app, tables, storageBlobs, setFailNextStorageUpload, setFailNextStorageRemove } = createMailTestEnv()

    const emp1Mb = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra', quota_bytes: 500 })
    const emp2Mb = await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp2.id, local_part: 'aagam', quota_bytes: 300 })

    expect(emp1Mb.status).toBe(201)
    expect(emp2Mb.status).toBe(201)

    const draftRes = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Files', body_text: 'Body' }) // 4 bytes
    const draftId = draftRes.body.draft.id

    // Storage failure releases reservation and rolls back cleanly
    setFailNextStorageUpload(true)
    const failedUp = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments`)
      .set('Authorization', 'Bearer emp1')
      .attach('file', Buffer.from('0123456789'), '../evil name?.txt')
    expect(failedUp.status).toBe(500)
    expect(tables.mail_storage_reservations.filter((r) => r.status === 'reserved')).toHaveLength(0)
    expect(tables.mail_attachments).toHaveLength(0)

    // Upload real attachment (200 bytes; even if client claims size_bytes=1 it uses actual buffer length)
    const upRes = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments`)
      .set('Authorization', 'Bearer emp1')
      .field('size_bytes', '1')
      .attach('file', Buffer.alloc(200, 'a'), 'report final.pdf')
    expect(upRes.status).toBe(201)
    expect(upRes.body.attachment.size_bytes).toBe(200)
    expect(upRes.body.attachment.safe_file_name).toBe('report-final.pdf')
    expect(storageBlobs.has(`mailbox-attachments/${upRes.body.attachment.storage_path}`)).toBe(true)

    // Over-quota upload fails with 507 (4 + 200 + 350 > 500)
    const overUp = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments`)
      .set('Authorization', 'Bearer emp1')
      .attach('file', Buffer.alloc(350, 'b'), 'too-big.bin')
    expect(overUp.status).toBe(507)

    // Over-25MB file rejected cleanly with 413
    const hugeBuf = Buffer.alloc(MAX_MAIL_ATTACHMENT_BYTES + 1, 'x')
    const hugeRes = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments`)
      .set('Authorization', 'Bearer emp1')
      .attach('file', hugeBuf, 'huge.zip')
    expect(hugeRes.status).toBe(413)

    // Recipient over quota blocks send with 507 and leaves zero partial deliveries or active locks
    const another200 = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments`)
      .set('Authorization', 'Bearer emp1')
      .attach('file', Buffer.alloc(150, 'c'), 'second.pdf')
    expect(another200.status).toBe(201)

    const overRecipientSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ draft_message_id: draftId }) // total 4 + 200 + 150 = 354 > emp2 quota 300
    expect(overRecipientSend.status).toBe(507)
    expect(tables.mail_deliveries).toHaveLength(0)
    expect(tables.mail_storage_reservations.filter((r) => r.status === 'reserved')).toHaveLength(0)

    // Delete second attachment to fit under recipient quota
    const delAtt = await request(app)
      .delete(`/api/mail/drafts/${draftId}/attachments/${another200.body.attachment.id}`)
      .set('Authorization', 'Bearer emp1')
    expect(delAtt.status).toBe(200)
    expect(storageBlobs.has(`mailbox-attachments/${another200.body.attachment.storage_path}`)).toBe(false)

    // Send succeeds now (204 <= 300)
    const sendOk = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ draft_message_id: draftId })
    expect(sendOk.status).toBe(201)

    // Authorized recipient can download; unauthorized employee cannot
    const emp2Download = await request(app)
      .get(`/api/mail/attachments/${upRes.body.attachment.id}/download`)
      .set('Authorization', 'Bearer emp2')
    expect(emp2Download.status).toBe(200)
    expect(emp2Download.body.signed_url).toContain('mailbox-attachments')

    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp3.id, local_part: 'dhruv' })
    const emp3Download = await request(app)
      .get(`/api/mail/attachments/${upRes.body.attachment.id}/download`)
      .set('Authorization', 'Bearer emp3')
    expect([403, 404]).toContain(emp3Download.status)
    expect(emp3Download.body.signed_url).toBeUndefined()

    // Both sender and recipient trash + permanently delete -> orphan message + attachment queued & cleaned
    const sentItemId = sendOk.body.sent_item.id
    const emp2Inbox = await request(app).get('/api/mail/messages?folder=Inbox').set('Authorization', 'Bearer emp2')
    const recItemId = emp2Inbox.body.items[0].id

    await request(app).patch(`/api/mail/messages/${sentItemId}/state`).set('Authorization', 'Bearer emp1').send({ folder: 'Trash' })
    await request(app).delete(`/api/mail/messages/${sentItemId}`).set('Authorization', 'Bearer emp1')

    setFailNextStorageRemove(true)
    await request(app).patch(`/api/mail/messages/${recItemId}/state`).set('Authorization', 'Bearer emp2').send({ folder: 'Trash' })
    const finalPurge = await request(app).delete(`/api/mail/messages/${recItemId}`).set('Authorization', 'Bearer emp2')
    expect(finalPurge.status).toBe(200)
    expect(finalPurge.body.purged_message).toBe(true)

    // Because first storage remove simulated error, cleanup queue item stays pending for Admin cleanup worker
    const pendingBefore = tables.mail_storage_cleanup_queue.filter((q) => q.status === 'pending')
    expect(pendingBefore).toHaveLength(1)

    const cleanupRes = await request(app)
      .post('/api/mail/admin/cleanup')
      .set('Authorization', 'Bearer admin')
      .send({})
    expect(cleanupRes.status).toBe(200)
    expect(cleanupRes.body.completed).toBe(1)
    expect(storageBlobs.has(`mailbox-attachments/${upRes.body.attachment.storage_path}`)).toBe(false)
  })

  it('purges draft attachments/storage on draft deletion and enforces mail rate limits', async () => {
    const { app, tables, storageBlobs } = createMailTestEnv({
      mailRateLimits: { sendMax: 2, writeMax: 10, readMax: 20, windowMs: 60_000 },
    })

    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra' })
    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp2.id, local_part: 'aagam' })

    const draft = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Discard me', body_text: 'Temp' })
    const draftId = draft.body.draft.id

    const up = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments`)
      .set('Authorization', 'Bearer emp1')
      .attach('file', Buffer.from('draft attachment bytes'), 'draft.txt')
    expect(up.status).toBe(201)
    const storageKey = `mailbox-attachments/${up.body.attachment.storage_path}`
    expect(storageBlobs.has(storageKey)).toBe(true)

    // Emp2 cannot delete emp1's draft
    const forbiddenDel = await request(app)
      .delete(`/api/mail/drafts/${draftId}`)
      .set('Authorization', 'Bearer emp2')
    expect(forbiddenDel.status).toBe(404)

    // Emp1 discards draft -> cascades attachments, cleans Storage, completes queue
    const delDraft = await request(app)
      .delete(`/api/mail/drafts/${draftId}`)
      .set('Authorization', 'Bearer emp1')
    expect(delDraft.status).toBe(200)
    expect(delDraft.body.purged_message).toBe(true)
    expect(tables.mail_messages.some((m) => m.id === draftId)).toBe(false)
    expect(tables.mail_attachments.some((a) => a.message_id === draftId)).toBe(false)
    expect(storageBlobs.has(storageKey)).toBe(false)
    expect(tables.mail_storage_cleanup_queue.every((q) => q.status === 'completed')).toBe(true)

    // Send rate limit (sendMax: 2) rejects 3rd send with 429
    const s1 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: '1', body_text: 'One' })
    const s2 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: '2', body_text: 'Two' })
    const s3 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: '3', body_text: 'Three' })
    expect(s1.status).toBe(201)
    expect(s2.status).toBe(201)
    expect(s3.status).toBe(429)
  })

  it('adversarial (simulated RPC/RLS): safe purge failure, atomic draft send rollback, concurrent idempotency & quota races', async () => {
    const {
      app,
      tables,
      storageBlobs,
      setFailNextPurge,
      setFailMidSendError,
      setFailSendQuotaCommit,
    } = createMailTestEnv()

    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra', quota_bytes: 500 })
    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp2.id, local_part: 'aagam', quota_bytes: 10_000 })

    // 1. Atomic draft rollback on mid-send failure & quota commit failure (H-2)
    const draftRes = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Critical draft', body_text: 'Keep me intact' })
    const draftId = draftRes.body.draft.id

    setFailMidSendError(true)
    const failMid = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ draft_message_id: draftId })
    expect(failMid.status).toBe(500)
    // Draft must remain editable draft with zero partial Sent/Inbox/delivery records
    expect(tables.mail_messages.find((m) => m.id === draftId).is_draft).toBe(true)
    expect(tables.mail_mailbox_items.filter((i) => i.message_id === draftId && i.folder === 'Drafts')).toHaveLength(1)
    expect(tables.mail_mailbox_items.filter((i) => i.message_id === draftId && i.folder === 'Inbox')).toHaveLength(0)
    expect(tables.mail_deliveries).toHaveLength(0)

    setFailSendQuotaCommit(true)
    const failCommit = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ draft_message_id: draftId })
    expect(failCommit.status).toBe(507)
    expect(tables.mail_messages.find((m) => m.id === draftId).is_draft).toBe(true)

    // Draft remains editable and sends cleanly on retry
    const editAfterFail = await request(app)
      .put(`/api/mail/drafts/${draftId}`)
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Recovered draft', body_text: 'Keep' })
    expect(editAfterFail.status).toBe(200)

    const sendRecovered = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ draft_message_id: draftId })
    expect(sendRecovered.status).toBe(201)

    // 2. Transient purge failure (H-1): never deletes shared message or other user's items
    const emp2Inbox = await request(app).get('/api/mail/messages?folder=Inbox').set('Authorization', 'Bearer emp2')
    const recItemId = emp2Inbox.body.items[0].id
    await request(app).patch(`/api/mail/messages/${recItemId}/state`).set('Authorization', 'Bearer emp2').send({ folder: 'Trash' })

    setFailNextPurge(true)
    const transientPurgeErr = await request(app)
      .delete(`/api/mail/messages/${recItemId}`)
      .set('Authorization', 'Bearer emp2')
    expect(transientPurgeErr.status).toBe(500)
    expect(tables.mail_messages.some((m) => m.id === draftId)).toBe(true)
    expect(tables.mail_mailbox_items.some((i) => i.id === recItemId)).toBe(true)

    // Deleting emp2's copy while emp1 still keeps Sent copy preserves mail_messages
    const deleteEmp2Only = await request(app)
      .delete(`/api/mail/messages/${recItemId}`)
      .set('Authorization', 'Bearer emp2')
    expect(deleteEmp2Only.status).toBe(200)
    expect(deleteEmp2Only.body.purged_message).toBe(false)
    expect(tables.mail_messages.some((m) => m.id === draftId)).toBe(true)

    // 3. Concurrent requests using identical X-Idempotency-Key (M-4)
    const [rA, rB] = await Promise.all([
      request(app)
        .post('/api/mail/messages/send')
        .set('Authorization', 'Bearer emp1')
        .set('X-Idempotency-Key', 'concurrent-idem-xyz')
        .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Race', body_text: 'Once' }),
      request(app)
        .post('/api/mail/messages/send')
        .set('Authorization', 'Bearer emp1')
        .set('X-Idempotency-Key', 'concurrent-idem-xyz')
        .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Race', body_text: 'Once' }),
    ])
    const statuses = [rA.status, rB.status].sort()
    expect(statuses).toEqual([201, 409])
    expect(tables.mail_messages.filter((m) => m.subject === 'Race')).toHaveLength(1)

    // 4. Concurrent quota reservations competing for remaining bytes
    const d2 = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Quota race', body_text: 'X' })
    const d2Id = d2.body.draft.id
    // emp1 has 500 quota and small used bytes (~9 bytes); two concurrent 300-byte reservations cannot both win (600 > 500)
    const [q1, q2] = await Promise.all([
      request(app)
        .post(`/api/mail/drafts/${d2Id}/attachments/prepare`)
        .set('Authorization', 'Bearer emp1')
        .send({ original_name: 'a.bin', expected_size_bytes: 300 }),
      request(app)
        .post(`/api/mail/drafts/${d2Id}/attachments/prepare`)
        .set('Authorization', 'Bearer emp1')
        .send({ original_name: 'b.bin', expected_size_bytes: 300 }),
    ])
    expect([q1.status, q2.status].sort()).toEqual([201, 507])
    expect(storageBlobs.size).toBe(0)
  })

  it('adversarial (simulated): signed 25MB upload verification, path traversal block, failed cleanup backoff retry, and revoked access', async () => {
    const { app, tables, storageBlobs, setFailNextStorageRemove } = createMailTestEnv()

    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra' })
    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp2.id, local_part: 'aagam' })
    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp3.id, local_part: 'dhruv' })

    const draft = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Big file', body_text: 'See file' })
    const draftId = draft.body.draft.id

    // Direct proxied multipart > 4 MB rejected cleanly with 413 guiding to signed upload
    const overProxied = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments`)
      .set('Authorization', 'Bearer emp1')
      .attach('file', Buffer.alloc(4 * 1024 * 1024 + 100, 'a'), 'big.pdf')
    expect(overProxied.status).toBe(413)

    // Signed upload > 4 MB (6 MB <= 25 MB) prepare -> upload -> finalize succeeds (M-1)
    const sixMb = 6 * 1024 * 1024
    const prep = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments/prepare`)
      .set('Authorization', 'Bearer emp1')
      .send({ original_name: 'design deck.pdf', expected_size_bytes: sixMb, mime_type: 'application/pdf' })
    expect(prep.status).toBe(201)
    expect(prep.body.signed_url).toContain('upload')

    // Path traversal blocked during finalize
    const traversal = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments/finalize`)
      .set('Authorization', 'Bearer emp1')
      .send({ reservation_id: prep.body.reservation_id, storage_path: `${draftId}/../../etc/passwd` })
    expect(traversal.status).toBe(400)

    // Size mismatch tampering (client reserved 100 bytes but uploaded 500 bytes) rejected + object cleaned + quota released
    const smallPrep = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments/prepare`)
      .set('Authorization', 'Bearer emp1')
      .send({ original_name: 'lie.bin', expected_size_bytes: 100 })
    expect(smallPrep.status).toBe(201)
    storageBlobs.set(`mailbox-attachments/${smallPrep.body.storage_path}`, Buffer.alloc(500, 'z'))

    const tamperedFin = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments/finalize`)
      .set('Authorization', 'Bearer emp1')
      .send({ reservation_id: smallPrep.body.reservation_id, storage_path: smallPrep.body.storage_path })
    expect(tamperedFin.status).toBe(409)
    expect(storageBlobs.has(`mailbox-attachments/${smallPrep.body.storage_path}`)).toBe(false)

    // Legitimate 6 MB finalize succeeds
    storageBlobs.set(`mailbox-attachments/${prep.body.storage_path}`, Buffer.alloc(sixMb, 'm'))
    const okFin = await request(app)
      .post(`/api/mail/drafts/${draftId}/attachments/finalize`)
      .set('Authorization', 'Bearer emp1')
      .send({
        reservation_id: prep.body.reservation_id,
        storage_path: prep.body.storage_path,
        original_name: 'design deck.pdf',
      })
    expect(okFin.status).toBe(201)
    expect(okFin.body.attachment.size_bytes).toBe(sixMb)

    // Failed cleanup queue retry with exponential backoff + eventual completion (M-2)
    setFailNextStorageRemove(true)
    await request(app)
      .delete(`/api/mail/drafts/${draftId}/attachments/${okFin.body.attachment.id}`)
      .set('Authorization', 'Bearer emp1')

    // Trigger queue worker: first remove error marks row status='failed', attempts=1
    setFailNextStorageRemove(true)
    const run1 = await request(app)
      .post('/api/mail/admin/cleanup')
      .set('Authorization', 'Bearer admin')
      .send({})
    expect(run1.status).toBe(200)
    expect(run1.body.failed).toBe(1)
    expect(tables.mail_storage_cleanup_queue[0].status).toBe('failed')
    expect(tables.mail_storage_cleanup_queue[0].attempts).toBe(1)

    // Immediate non-forced retry skips row while within backoff window
    const run2 = await request(app)
      .post('/api/mail/admin/cleanup')
      .set('Authorization', 'Bearer admin')
      .send({})
    expect(run2.status).toBe(200)
    expect(run2.body.skipped_backoff).toBe(1)
    expect(run2.body.processed).toBe(0)

    // Retry when backoff elapsed (or forced) completes cleanup & removes blob
    const run3 = await request(app)
      .post('/api/mail/admin/cleanup')
      .set('Authorization', 'Bearer admin')
      .send({ force: true })
    expect(run3.status).toBe(200)
    expect(run3.body.completed).toBe(1)
    expect(tables.mail_storage_cleanup_queue[0].status).toBe('completed')
    expect(storageBlobs.has(`mailbox-attachments/${prep.body.storage_path}`)).toBe(false)

    // Revoked mailbox access blocked and excluded from active directory
    const adminOver = await request(app).get('/api/mail/admin/overview').set('Authorization', 'Bearer admin')
    const emp3Mb = adminOver.body.mailboxes.find((m) => m.email_address === 'dhruv@tejaskpai.com')
    await request(app)
      .patch(`/api/mail/admin/mailboxes/${emp3Mb.id}/status`)
      .set('Authorization', 'Bearer admin')
      .send({ status: 'revoked' })

    const revokedMessages = await request(app).get('/api/mail/messages').set('Authorization', 'Bearer emp3')
    expect(revokedMessages.status).toBe(403)
    const revokedSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp3')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Revoked', body_text: 'No' })
    expect(revokedSend.status).toBe(403)

    const dir = await request(app).get('/api/mail/directory').set('Authorization', 'Bearer emp1')
    expect(dir.body.mailboxes.some((m) => m.email_address === 'dhruv@tejaskpai.com')).toBe(false)
  })

  it('adversarial (simulated): HTML sanitization, cross-user thread isolation, self-send quota, >1000 pagination, and multi-instance rate limits', async () => {
    const { app, makeSiblingApp, tables } = createMailTestEnv({
      mailRateLimits: { sendMax: 3, writeMax: 50, readMax: 50, windowMs: 60_000 },
    })

    for (const [user, localPart] of [
      [USERS.emp1, 'mudra'],
      [USERS.emp2, 'aagam'],
      [USERS.emp3, 'dhruv'],
    ]) {
      await request(app)
        .post('/api/mail/admin/mailboxes')
        .set('Authorization', 'Bearer admin')
        .send({ user_id: user.id, local_part: localPart })
    }

    // 1. HTML script, event handler, and unsafe URL sanitization (L-3)
    const dirtyHtml =
      '<p onclick="alert(1)">Hello</p><script>steal()</script><iframe src="https://evil.com"></iframe>' +
      '<img src="x" onerror="pwn()"><a href="javascript:alert(2)">Bad</a><a href="https://tejaskpai.com">Good</a>'
    const dirtySend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({
        to_emails: ['aagam@tejaskpai.com'],
        subject: 'XSS test',
        body_text: 'Hello',
        body_html: dirtyHtml,
      })
    expect(dirtySend.status).toBe(201)
    const cleanHtml = dirtySend.body.message.body_html
    expect(cleanHtml).not.toContain('<script')
    expect(cleanHtml).not.toContain('<iframe')
    expect(cleanHtml).not.toContain('onerror')
    expect(cleanHtml).not.toContain('onclick')
    expect(cleanHtml).not.toContain('javascript:')
    expect(cleanHtml).toContain('<p>Hello</p>')
    expect(cleanHtml).toContain('<a href="https://tejaskpai.com" rel="noopener noreferrer">Good</a>')

    // 2. Cross-user thread isolation: emp2 forks private sub-reply to emp3 only -> emp1 cannot see it in thread
    const rootMsgId = dirtySend.body.message.id
    const privateReply = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp2')
      .send({
        to_emails: ['dhruv@tejaskpai.com'],
        subject: 'Re: Side note',
        body_text: 'Only Dhruv should see this',
        parent_message_id: rootMsgId,
      })
    expect(privateReply.status).toBe(201)

    const emp1Detail = await request(app)
      .get(`/api/mail/messages/${dirtySend.body.sent_item.id}`)
      .set('Authorization', 'Bearer emp1')
    expect(emp1Detail.status).toBe(200)
    expect(emp1Detail.body.thread).toHaveLength(1)
    expect(emp1Detail.body.thread.some((t) => t.message_id === privateReply.body.message.id)).toBe(false)

    // 3. Self-send counts message bytes ONCE per mailbox (not doubled)
    const beforeUsage = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer emp3')
    const usedBefore = beforeUsage.body.storage.used_bytes

    const selfBody = 'Self-accounting check' // 21 bytes
    const selfSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp3')
      .send({
        to_emails: ['dhruv@tejaskpai.com'],
        subject: 'Note to self',
        body_text: selfBody,
      })
    expect(selfSend.status).toBe(201)

    const afterUsage = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer emp3')
    expect(afterUsage.body.storage.used_bytes - usedBefore).toBe(Buffer.byteLength(selfBody, 'utf8'))

    // 4. Pagination beyond 1,000 mailbox items (L-2)
    const emp3Mb = tables.internal_mailboxes.find((m) => m.email_address === 'dhruv@tejaskpai.com')
    const baseMs = Date.UTC(2026, 5, 1)
    for (let idx = 0; idx < 1250; idx += 1) {
      const mId = crypto.randomUUID()
      const ts = new Date(baseMs + idx * 1000).toISOString()
      tables.mail_messages.push({
        id: mId,
        thread_id: crypto.randomUUID(),
        sender_mailbox_id: emp3Mb.id,
        sender_user_id: USERS.emp3.id,
        from_name: 'Dhruv',
        from_email: 'dhruv@tejaskpai.com',
        to_emails: ['dhruv@tejaskpai.com'],
        cc_emails: [],
        subject: `Bulk Item #${idx + 1}`,
        snippet: 'Bulk',
        body_text: 'Bulk',
        body_html: null,
        raw_size_bytes: 4,
        source_channel: 'internal',
        status: 'sent',
        is_draft: false,
        sent_at: ts,
        created_at: ts,
      })
      tables.mail_mailbox_items.push({
        id: crypto.randomUUID(),
        mailbox_id: emp3Mb.id,
        message_id: mId,
        folder: 'Inbox',
        recipient_role: 'to',
        is_unread: true,
        is_starred: false,
        is_archived: false,
        deleted_at: null,
        created_at: ts,
      })
    }

    const page25 = await request(app)
      .get('/api/mail/messages?folder=Inbox&page=25&limit=50')
      .set('Authorization', 'Bearer emp3')
    expect(page25.status).toBe(200)
    expect(page25.body.total).toBeGreaterThanOrEqual(1252)
    expect(page25.body.items).toHaveLength(50)

    const overviewOver1k = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer emp3')
    expect(overviewOver1k.body.counts.Inbox).toBeGreaterThanOrEqual(1252)

    // 5. Shared multi-instance rate limiting across separate Vercel serverless containers (M-3)
    const siblingApp = makeSiblingApp({ sendMax: 3, writeMax: 50, readMax: 50, windowMs: 60_000 })
    // emp2 already sent 1 message above via `app`; send 2 more across siblingApp -> 4th across app fails with 429
    const w2 = await request(siblingApp)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp2')
      .send({ to_emails: ['mudra@tejaskpai.com'], subject: 'Inst2-A', body_text: 'a' })
    const w3 = await request(siblingApp)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp2')
      .send({ to_emails: ['mudra@tejaskpai.com'], subject: 'Inst2-B', body_text: 'b' })
    const w4 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp2')
      .send({ to_emails: ['mudra@tejaskpai.com'], subject: 'Inst1-Blocked', body_text: 'c' })
    expect(w2.status).toBe(201)
    expect(w3.status).toBe(201)
    expect(w4.status).toBe(429)
  })

  it('supports bidirectional Admin & Employee compose, send, receive, reply, drafts, Sent folders, and rejects unauthorized access', async () => {
    const { app } = createMailTestEnv()

    for (const [user, localPart] of [
      [USERS.admin, 'mentor'],
      [USERS.emp1, 'mudra'],
      [USERS.emp2, 'aagam'],
    ]) {
      const prov = await request(app)
        .post('/api/mail/admin/mailboxes')
        .set('Authorization', 'Bearer admin')
        .send({ user_id: user.id, local_part: localPart })
      expect(prov.status).toBe(201)
    }

    // Subject is required before sending
    const noSubjectSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({ to_emails: ['mudra@tejaskpai.com'], subject: '   ', body_text: 'Missing subject' })
    expect(noSubjectSend.status).toBe(400)

    // 1. Admin sends an email to Employee (mudra)
    const adminSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({
        to_emails: ['mudra@tejaskpai.com'],
        subject: 'Weekly Operations Sync',
        body_text: 'Please share this week status.',
      })
    expect(adminSend.status).toBe(201)
    expect(adminSend.body.message.from_email).toBe('mentor@tejaskpai.com')
    expect(adminSend.body.sent_item.folder).toBe('Sent')

    // Admin sees it in Admin Sent folder
    const adminSent = await request(app).get('/api/mail/messages?folder=Sent').set('Authorization', 'Bearer admin')
    expect(adminSent.body.items.some((i) => i.message.subject === 'Weekly Operations Sync')).toBe(true)

    // 2. Employee receives it unread, reads it (unread count updates), and replies to Admin
    const empOverviewBefore = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer emp1')
    expect(empOverviewBefore.body.counts.InboxUnread).toBe(1)

    const empInbox = await request(app).get('/api/mail/messages?folder=Inbox').set('Authorization', 'Bearer emp1')
    const receivedByEmp = empInbox.body.items.find((i) => i.message.subject === 'Weekly Operations Sync')
    expect(receivedByEmp).toBeTruthy()
    expect(receivedByEmp.is_unread).toBe(true)

    const markRead = await request(app)
      .patch(`/api/mail/messages/${receivedByEmp.id}/state`)
      .set('Authorization', 'Bearer emp1')
      .send({ is_unread: false })
    expect(markRead.status).toBe(200)

    const empOverviewAfter = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer emp1')
    expect(empOverviewAfter.body.counts.InboxUnread).toBe(0)

    const empReply = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({
        to_emails: ['mentor@tejaskpai.com'],
        subject: 'Re: Weekly Operations Sync',
        body_text: 'All client deliverables are on track.',
        parent_message_id: receivedByEmp.message_id,
      })
    expect(empReply.status).toBe(201)
    expect(empReply.body.message.thread_id).toBe(adminSend.body.message.thread_id)

    // 3. Employee sends a fresh email to Admin
    const empDirect = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({
        to_emails: ['mentor@tejaskpai.com'],
        subject: 'Budget Approval Request',
        body_text: 'Requesting approval for Q2 tools.',
      })
    expect(empDirect.status).toBe(201)

    // 4. Admin receives both messages unread and replies back to Employee
    const adminOverview = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer admin')
    expect(adminOverview.body.counts.InboxUnread).toBe(2)

    const adminInbox = await request(app).get('/api/mail/messages?folder=Inbox').set('Authorization', 'Bearer admin')
    const budgetMsg = adminInbox.body.items.find((i) => i.message.subject === 'Budget Approval Request')
    expect(budgetMsg).toBeTruthy()

    const adminReply = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({
        to_emails: ['mudra@tejaskpai.com'],
        subject: 'Re: Budget Approval Request',
        body_text: 'Approved.',
        parent_message_id: budgetMsg.message_id,
      })
    expect(adminReply.status).toBe(201)
    expect(adminReply.body.message.thread_id).toBe(empDirect.body.message.thread_id)

    // 5. Both Admin and Employee can save, reopen, and view their own Drafts
    const adminDraft = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer admin')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Admin Draft Note', body_text: 'Draft body' })
    expect(adminDraft.status).toBe(201)

    const empDraft = await request(app)
      .post('/api/mail/drafts')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['mentor@tejaskpai.com'], subject: 'Emp Draft Note', body_text: 'Draft body 2' })
    expect(empDraft.status).toBe(201)

    const adminDraftsList = await request(app).get('/api/mail/messages?folder=Drafts').set('Authorization', 'Bearer admin')
    const empDraftsList = await request(app).get('/api/mail/messages?folder=Drafts').set('Authorization', 'Bearer emp1')
    expect(adminDraftsList.body.items.map((i) => i.message.subject)).toEqual(['Admin Draft Note'])
    expect(empDraftsList.body.items.map((i) => i.message.subject)).toEqual(['Emp Draft Note'])

    // 6. Own Sent messages match only their own sent items
    const empSent = await request(app).get('/api/mail/messages?folder=Sent').set('Authorization', 'Bearer emp1')
    expect(empSent.body.items.map((i) => i.message.subject)).toContain('Budget Approval Request')
    expect(empSent.body.items.map((i) => i.message.subject)).not.toContain('Weekly Operations Sync')

    // 7. Unauthorized mailbox/draft/message access is rejected
    const uninvolvedRead = await request(app)
      .get(`/api/mail/messages/${budgetMsg.id}`)
      .set('Authorization', 'Bearer emp2')
    expect(uninvolvedRead.status).toBe(404)

    const hijackAdminDraft = await request(app)
      .put(`/api/mail/drafts/${adminDraft.body.draft.id}`)
      .set('Authorization', 'Bearer emp1')
      .send({ subject: 'Tampered', body_text: 'Nope' })
    expect(hijackAdminDraft.status).toBe(403)

    const adminReadEmpDraft = await request(app)
      .get(`/api/mail/messages/${empDraftsList.body.items[0].id}`)
      .set('Authorization', 'Bearer admin')
    expect(adminReadEmpDraft.status).toBe(404)
  })

  it('enables universal company-wide sending across Admin and Employees A/B/C while excluding inactive/unprovisioned/external addresses', async () => {
    const { app, tables } = createMailTestEnv()

    for (const [user, localPart] of [
      [USERS.admin, 'mentor'],
      [USERS.emp1, 'mudra'],
      [USERS.emp2, 'aagam'],
      [USERS.emp3, 'dhruv'],
    ]) {
      const res = await request(app)
        .post('/api/mail/admin/mailboxes')
        .set('Authorization', 'Bearer admin')
        .send({ user_id: user.id, local_part: localPart })
      expect(res.status).toBe(201)
    }

    // Add a legacy active-status mailbox whose portal user account was deactivated (is_active=false)
    tables.internal_mailboxes.push({
      id: crypto.randomUUID(),
      user_id: USERS.inactive.id,
      display_name: USERS.inactive.full_name,
      account_type: 'employee',
      local_part: 'former',
      domain: 'tejaskpai.com',
      email_address: 'former@tejaskpai.com',
      status: 'active',
      quota_bytes: DEFAULT_MAILBOX_QUOTA_BYTES,
      provisioned_by: USERS.admin.id,
      created_at: new Date().toISOString(),
    })

    // Directory for any active user (Admin or Employee) includes all 4 active provisioned mailboxes and excludes inactive user
    const empDir = await request(app)
      .get('/api/mail/directory')
      .set('Authorization', 'Bearer emp2')
    expect(empDir.status).toBe(200)
    const dirEmails = empDir.body.mailboxes.map((m) => m.email_address).sort()
    expect(dirEmails).toEqual([
      'aagam@tejaskpai.com',
      'dhruv@tejaskpai.com',
      'mentor@tejaskpai.com',
      'mudra@tejaskpai.com',
    ])
    expect(dirEmails).not.toContain('former@tejaskpai.com')

    // Search by name and email in directory
    const searchByName = await request(app)
      .get('/api/mail/directory?search=dhruv')
      .set('Authorization', 'Bearer emp1')
    expect(searchByName.body.mailboxes.map((m) => m.email_address)).toEqual(['dhruv@tejaskpai.com'])

    // 1. Admin -> Employee A
    const m1 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({ to_emails: ['mudra@tejaskpai.com'], subject: 'Admin to Emp A', body_text: 'Hello A' })
    expect(m1.status).toBe(201)

    // 2. Employee A -> Employee B
    const m2 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['aagam@tejaskpai.com'], subject: 'Emp A to Emp B', body_text: 'Hello B' })
    expect(m2.status).toBe(201)

    // 3. Employee B -> Employee C
    const m3 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp2')
      .send({ to_emails: ['dhruv@tejaskpai.com'], subject: 'Emp B to Emp C', body_text: 'Hello C' })
    expect(m3.status).toBe(201)

    // 4. Employee C -> Admin
    const m4 = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp3')
      .send({ to_emails: ['mentor@tejaskpai.com'], subject: 'Emp C to Admin', body_text: 'Hello Admin' })
    expect(m4.status).toBe(201)

    // 5. Admin sends to multiple employees using To, CC, and confidential BCC
    const mMulti = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({
        to_emails: ['mudra@tejaskpai.com'],
        cc_emails: ['aagam@tejaskpai.com'],
        bcc_emails: ['dhruv@tejaskpai.com'],
        subject: 'Company-Wide Notice',
        body_text: 'Multi-recipient broadcast',
      })
    expect(mMulti.status).toBe(201)
    expect(mMulti.body.deliveries).toHaveLength(3)

    // BCC confidentiality: To (emp1) and CC (emp2) never see BCC; Admin Sent sees BCC; emp3 receives Inbox copy
    const emp1Inbox = await request(app).get('/api/mail/messages?folder=Inbox').set('Authorization', 'Bearer emp1')
    const emp2Inbox = await request(app).get('/api/mail/messages?folder=Inbox').set('Authorization', 'Bearer emp2')
    const emp3Inbox = await request(app).get('/api/mail/messages?folder=Inbox').set('Authorization', 'Bearer emp3')
    const adminSent = await request(app).get('/api/mail/messages?folder=Sent').set('Authorization', 'Bearer admin')

    const noticeEmp1 = emp1Inbox.body.items.find((i) => i.message.subject === 'Company-Wide Notice')
    const noticeEmp2 = emp2Inbox.body.items.find((i) => i.message.subject === 'Company-Wide Notice')
    const noticeEmp3 = emp3Inbox.body.items.find((i) => i.message.subject === 'Company-Wide Notice')
    const noticeAdminSent = adminSent.body.items.find((i) => i.message.subject === 'Company-Wide Notice')

    expect(noticeEmp1.message.bcc_emails).toBeUndefined()
    expect(noticeEmp2.message.bcc_emails).toBeUndefined()
    expect(noticeEmp3.recipient_role).toBe('bcc')
    expect(noticeAdminSent.message.bcc_emails).toEqual(['dhruv@tejaskpai.com'])

    // Every user sees only their own Sent and Inbox messages
    const emp1SentSubjects = (await request(app).get('/api/mail/messages?folder=Sent').set('Authorization', 'Bearer emp1'))
      .body.items.map((i) => i.message.subject)
    expect(emp1SentSubjects).toEqual(['Emp A to Emp B'])
    expect(emp1Inbox.body.items.map((i) => i.message.subject).sort()).toEqual(['Admin to Emp A', 'Company-Wide Notice'])

    // Inactive user mailbox, unprovisioned internal address, and external domains (Gmail/Outlook) rejected
    const inactiveSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['former@tejaskpai.com'], subject: 'Inactive user', body_text: 'Blocked' })
    expect(inactiveSend.status).toBe(400)

    const unprovSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['ghost@tejaskpai.com'], subject: 'Unprovisioned', body_text: 'Blocked' })
    expect(unprovSend.status).toBe(400)

    const gmailSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({ to_emails: ['person@gmail.com'], subject: 'External Gmail', body_text: 'Blocked' })
    expect(gmailSend.status).toBe(403)

    const outlookSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({ to_emails: ['person@outlook.com'], subject: 'External Outlook', body_text: 'Blocked' })
    expect(outlookSend.status).toBe(403)
  })

  it('enforces shared rate-limit verification on Mail Server Manager: success, missing migration 011, DB failure, and unauthorized access', async () => {
    // 1. Successful verification for Admin + shared rate limit enforcement + unauthorized rejection
    const { app } = createMailTestEnv({
      mailRateLimits: { readMax: 2, writeMax: 10, sendMax: 10, windowMs: 60_000 },
    })

    const unauth = await request(app).get('/api/mail/admin/overview')
    expect(unauth.status).toBe(401)

    const empForbidden = await request(app)
      .get('/api/mail/admin/overview')
      .set('Authorization', 'Bearer emp1')
    expect(empForbidden.status).toBe(403)

    const ok1 = await request(app).get('/api/mail/admin/overview').set('Authorization', 'Bearer admin')
    expect(ok1.status).toBe(200)
    expect(ok1.body.summary).toBeTruthy()

    const ok2 = await request(app).get('/api/mail/admin/overview').set('Authorization', 'Bearer admin')
    expect(ok2.status).toBe(200)

    const limited = await request(app).get('/api/mail/admin/overview').set('Authorization', 'Bearer admin')
    expect(limited.status).toBe(429)

    // 2. Missing Migration 011 (PGRST202): fails closed with 503 and clear setup message
    const baseMissing = createMailTestEnv()
    const missingSchemaApp = createApp({
      supabaseConfigured: true,
      getDb: () => baseMissing.makeDbClient(USERS.admin),
      getSystemDb: () => ({
        from: (t) => baseMissing.systemDb.from(t),
        rpc: async (fnName) => {
          if (fnName === 'check_mail_rate_limit') {
            return {
              data: null,
              error: {
                code: 'PGRST202',
                message:
                  'Could not find the function public.check_mail_rate_limit(p_bucket_key, p_max_requests, p_window_seconds) in the schema cache',
              },
            }
          }
          return { data: null, error: { code: 'PGRST202', message: 'Not found' } }
        },
      }),
      verifyToken: async () => ({ id: USERS.admin.id, email: USERS.admin.email }),
    })

    const missingRes = await request(missingSchemaApp)
      .get('/api/mail/admin/overview')
      .set('Authorization', 'Bearer admin')
    expect(missingRes.status).toBe(503)
    expect(missingRes.body.error).toContain('011_internal_mail_server.sql')

    // 3. Unexpected DB failure (XX000): fails closed with 503 without bypassing rate limiting
    const dbFailureApp = createApp({
      supabaseConfigured: true,
      getDb: () => baseMissing.makeDbClient(USERS.admin),
      getSystemDb: () => ({
        from: (t) => baseMissing.systemDb.from(t),
        rpc: async () => ({
          data: null,
          error: { code: 'XX000', message: 'connection terminated unexpectedly' },
        }),
      }),
      verifyToken: async () => ({ id: USERS.admin.id, email: USERS.admin.email }),
    })

    const failRes = await request(dbFailureApp)
      .get('/api/mail/admin/overview')
      .set('Authorization', 'Bearer admin')
    expect(failRes.status).toBe(503)
    expect(failRes.body.error).toBe('Failed to verify mail rate limit.')
  })

  it('attaches authenticated composer digital signature (name, designation, company email) for Admin and Employees without spoofing', async () => {
    const { app } = createMailTestEnv()

    // Provision Admin & Employee mailboxes
    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.admin.id, local_part: 'mentor', account_type: 'admin' })
    await request(app)
      .post('/api/mail/admin/mailboxes')
      .set('Authorization', 'Bearer admin')
      .send({ user_id: USERS.emp1.id, local_part: 'mudra', account_type: 'employee' })

    // Mailbox overview returns each user's authoritative signature profile
    const adminOverview = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer admin')
    expect(adminOverview.status).toBe(200)
    expect(adminOverview.body.signature).toMatchObject({
      name: 'Company Admin',
      designation: 'Director',
      company: 'TEJASKP AI SOFTWARE',
      email: 'mentor@tejaskpai.com',
    })

    const empOverview = await request(app).get('/api/mail/mailbox').set('Authorization', 'Bearer emp1')
    expect(empOverview.status).toBe(200)
    expect(empOverview.body.signature).toMatchObject({
      name: 'Mudra Patel',
      designation: 'Account Specialist',
      company: 'TEJASKP AI SOFTWARE',
      email: 'mudra@tejaskpai.com',
    })

    // Admin sends email with include_signature: true (even if tampered trailing block passed, backend enforces authentic Admin signature)
    const adminSend = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer admin')
      .send({
        to_emails: ['mudra@tejaskpai.com'],
        subject: 'Quarterly review',
        body_text:
          'Hi Mudra,\n\nPlease share your client status sheet.\n\n--\nDigital Signature\nFake Name\nFake Role | TEJASKP AI SOFTWARE\nmentor@tejaskpai.com',
        include_signature: true,
      })
    expect(adminSend.status).toBe(201)
    expect(adminSend.body.message.body_text).not.toContain('Fake Name')
    expect(adminSend.body.message.body_text).toBe(
      'Hi Mudra,\n\nPlease share your client status sheet.\n\n--\nDigital Signature\nCompany Admin\nDirector | TEJASKP AI SOFTWARE\nmentor@tejaskpai.com'
    )

    // Employee replies with include_signature: true -> Admin's quoted signature remains intact, Employee's own signature appended at end
    const empReply = await request(app)
      .post('/api/mail/messages/send')
      .set('Authorization', 'Bearer emp1')
      .send({
        to_emails: ['mentor@tejaskpai.com'],
        parent_message_id: adminSend.body.message.id,
        subject: 'Re: Quarterly review',
        body_text: `Uploaded now.\n\n--- On 2026-12-23, mentor@tejaskpai.com wrote ---\n${adminSend.body.message.body_text}`,
        include_signature: true,
      })
    expect(empReply.status).toBe(201)
    expect(empReply.body.message.body_text).toContain('Company Admin\nDirector | TEJASKP AI SOFTWARE')
    expect(
      empReply.body.message.body_text.endsWith(
        '\n\n--\nDigital Signature\nMudra Patel\nAccount Specialist | TEJASKP AI SOFTWARE\nmudra@tejaskpai.com'
      )
    ).toBe(true)
  })
})
