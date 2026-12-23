import crypto from 'node:crypto'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import {
  ADMIN_ACCOUNT_EMAIL,
  seedAdminEmployeeProjectMail,
} from '../server/data/adminEmployeeProjectMailSeed.js'

const ADMIN_ID = '13c953ba-6634-4579-a4de-622a09aa5c11'
const EMPLOYEES = [
  { id: '3cab41eb-1226-43d2-a209-18a59fff38c5', email: 'adam@tejaskpai.com', full_name: 'Adam', role: 'employee', job_title: 'HR', is_active: true },
  { id: '56fc5840-9a3c-4dd4-9494-488d46bd4355', email: 'eve@tejaskpai.com', full_name: 'Eve Patel', role: 'employee', job_title: 'Account Specialist', is_active: true },
  { id: '21cb8a96-a492-435e-aeea-d34e21c6f559', email: 'riya.mehta@tejaskpai.com', full_name: 'Riya Mehta', role: 'employee', job_title: 'Client Relationship Manager', is_active: true },
  { id: '0a6246f2-cd9a-4121-a6b4-9d1be6cea711', email: 'kunal.desai@tejaskpai.com', full_name: 'Kunal Desai', role: 'employee', job_title: 'Project Manager', is_active: true },
  { id: 'd87eddba-d424-4581-a96e-e5be8dcdd5bb', email: 'dev.patel@tejaskpai.com', full_name: 'Dev Patel', role: 'employee', job_title: 'Software Developer', is_active: true },
  { id: '7037c4af-1b0c-463e-a546-11d353a8bafb', email: 'nisha.shah@tejaskpai.com', full_name: 'Nisha Shah', role: 'employee', job_title: 'Quality Assurance Engineer', is_active: true },
  { id: 'ffd858e2-4abd-4999-a607-0d93f4bf743a', email: 'aarav.joshi@tejaskpai.com', full_name: 'Aarav Joshi', role: 'employee', job_title: 'Business Analyst', is_active: true },
  { id: '75247376-f177-4672-ade6-79c93e231c50', email: 'shah.aagam@tejaskpai.com', full_name: 'Shah Aagam', role: 'employee', job_title: 'Project Coordinator', is_active: true },
]

function createAdminMailTestStore() {
  const existingMsgId = '99999999-9999-4999-8999-999999999999'
  const tables = {
    users: [
      { id: ADMIN_ID, email: ADMIN_ACCOUNT_EMAIL, full_name: 'Admin', role: 'admin', job_title: 'Admin', avatar_initials: 'AD', is_active: true },
      ...EMPLOYEES.map((e) => ({ ...e, avatar_initials: e.full_name.slice(0, 2).toUpperCase() })),
    ],
    mail_server_settings: [
      {
        setting_key: 'default',
        default_domain: 'tejaskpai.com',
        default_quota_bytes: 5368709120,
        transport_mode: 'internal_only',
        external_sending_enabled: false,
      },
    ],
    internal_mailboxes: EMPLOYEES.map((e, i) => ({
      id: `88888888-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      user_id: e.id,
      display_name: e.full_name,
      account_type: 'employee',
      local_part: e.email.split('@')[0],
      domain: 'tejaskpai.com',
      email_address: e.email,
      status: 'active',
      quota_bytes: 5368709120,
    })),
    mail_messages: [
      {
        id: existingMsgId,
        thread_id: '77777777-7777-4777-8777-777777777777',
        parent_message_id: null,
        sender_mailbox_id: '88888888-0000-4000-8000-000000000008',
        sender_user_id: EMPLOYEES[7].id,
        from_name: 'Shah Aagam',
        from_email: 'shah.aagam@tejaskpai.com',
        to_emails: ['riya.mehta@tejaskpai.com'],
        cc_emails: [],
        subject: 'Pre-existing Colleague Thread',
        snippet: 'Leave intact',
        body_text: 'Pre-existing colleague message',
        raw_size_bytes: 28,
        source_channel: 'internal',
        status: 'sent',
        is_draft: false,
        sent_at: '2026-01-08T05:00:00Z',
        created_at: '2026-01-08T05:00:00Z',
      },
    ],
    mail_mailbox_items: [],
    mail_attachments: [],
    mail_deliveries: [],
  }

  function matchOrCondition(row, expr) {
    return expr.split(',').some((clause) => {
      const m = clause.trim().match(/^([a-zA-Z0-9_]+)\.ilike\.%(.*)\%$/)
      if (!m) return false
      const val = row[m[1]]
      const needle = m[2].toLowerCase()
      if (Array.isArray(val)) return val.some((entry) => String(entry).toLowerCase().includes(needle))
      return String(val || '').toLowerCase().includes(needle)
    })
  }

  function hydrate(table, row) {
    const out = { ...row }
    if (table === 'mail_mailbox_items') {
      const msg = tables.mail_messages.find((m) => m.id === row.message_id)
      out.message = msg ? { ...msg } : null
    }
    return out
  }

  const db = {
    from: (table) => {
      const filters = []
      const orders = []
      let rangeSlice = null
      let limitVal = null
      let mode = 'select'
      let payloadRows = null

      const apply = () => {
        let rows = (tables[table] || []).map((r) => hydrate(table, r))
        for (const f of filters) {
          if (f.type === 'eq') rows = rows.filter((r) => r[f.col] === f.val)
          if (f.type === 'neq') rows = rows.filter((r) => r[f.col] !== f.val)
          if (f.type === 'in') {
            const set = new Set(f.vals.map((v) => String(v).toLowerCase()))
            rows = rows.filter((r) => set.has(String(r[f.col] || '').toLowerCase()))
          }
          if (f.type === 'or') rows = rows.filter((r) => matchOrCondition(r, f.expr))
        }
        if (orders.length > 0) {
          rows.sort((a, b) => {
            for (const o of orders) {
              const cmp = String(a[o.col] || '').localeCompare(String(b[o.col] || ''))
              if (cmp !== 0) return o.ascending ? cmp : -cmp
            }
            return 0
          })
        }
        if (rangeSlice) rows = rows.slice(rangeSlice[0], rangeSlice[1] + 1)
        if (limitVal != null) rows = rows.slice(0, limitVal)
        return rows
      }

      const execute = async () => {
        if (mode === 'insert') {
          const list = Array.isArray(payloadRows) ? payloadRows : [payloadRows]
          const inserted = list.map((item) => {
            const row = { id: crypto.randomUUID(), ...item }
            tables[table].push(row)
            return row
          })
          return { data: inserted, error: null }
        }
        if (mode === 'upsert') {
          const list = Array.isArray(payloadRows) ? payloadRows : [payloadRows]
          for (const item of list) {
            const idx = (tables[table] || []).findIndex((r) => r.id === item.id)
            if (idx >= 0) tables[table][idx] = { ...tables[table][idx], ...item }
            else tables[table].push({ ...item })
          }
          return { data: list, error: null }
        }
        const rows = apply()
        return { data: rows, error: null, count: rows.length }
      }

      const qb = {
        select() { return qb },
        insert(rows) {
          mode = 'insert'
          payloadRows = rows
          return qb
        },
        upsert(rows) {
          mode = 'upsert'
          payloadRows = rows
          return qb
        },
        eq(col, val) { filters.push({ type: 'eq', col, val }); return qb },
        neq(col, val) { filters.push({ type: 'neq', col, val }); return qb },
        in(col, vals) { filters.push({ type: 'in', col, vals }); return qb },
        or(expr) { filters.push({ type: 'or', expr }); return qb },
        order(col, opts = {}) { orders.push({ col, ascending: opts.ascending !== false }); return qb },
        range(from, to) { rangeSlice = [from, to]; return qb },
        limit(n) { limitVal = n; return qb },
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
    async rpc(fnName, args = {}) {
      if (fnName === 'check_mail_rate_limit') {
        return { data: { allowed: true, retry_after_seconds: 0 }, error: null }
      }
      if (fnName === 'get_mailbox_storage_usage') {
        const mb = tables.internal_mailboxes.find((m) => m.id === args.p_mailbox_id)
        return {
          data: {
            mailbox_id: mb.id,
            status: mb.status,
            quota_bytes: mb.quota_bytes,
            used_bytes: 0,
            available_bytes: mb.quota_bytes,
            percent_used: 0,
          },
          error: null,
        }
      }
      return { data: null, error: { code: '42883', message: `Unsupported RPC ${fnName}` } }
    },
  }

  return { db, tables, existingMsgId }
}

describe('Admin <-> Employee Jan-Dec 2026 project & redo conversations', () => {
  it('provisions admin@tejaskpai.com if absent, seeds all 12 months + REDO threads idempotently, and preserves existing mail', async () => {
    const { db, tables, existingMsgId } = createAdminMailTestStore()

    const first = await seedAdminEmployeeProjectMail(db)
    expect(first.dry_run).toBe(false)
    expect(first.admin_mailbox_provisioned).toBe(true)
    expect(first.admin_mailbox_email).toBe(ADMIN_ACCOUNT_EMAIL)
    expect(first.threads_count).toBe(16)
    expect(first.redo_threads_count).toBe(8)
    expect(first.messages_count).toBe(40)
    expect(first.mailbox_items_count).toBe(80)
    expect(first.deliveries_count).toBe(40)

    // Idempotent repeat run reuses admin mailbox and creates zero duplicates
    const second = await seedAdminEmployeeProjectMail(db)
    expect(second.admin_mailbox_provisioned).toBe(false)
    expect(tables.mail_messages).toHaveLength(41)
    expect(tables.mail_messages.some((m) => m.id === existingMsgId)).toBe(true)

    // All 12 months (2026-01 .. 2026-12) and all 8 employees covered
    const seededMsgs = tables.mail_messages.filter((m) => m.id !== existingMsgId)
    const monthsCovered = new Set(seededMsgs.map((m) => String(m.sent_at).slice(0, 7)))
    expect(monthsCovered.size).toBe(12)
    for (let m = 1; m <= 12; m++) {
      expect(monthsCovered.has(`2026-${String(m).padStart(2, '0')}`)).toBe(true)
    }

    for (const emp of EMPLOYEES) {
      const empParticipates = seededMsgs.some(
        (m) => m.from_email === emp.email || m.to_emails.includes(emp.email)
      )
      expect(empParticipates).toBe(true)
    }

    // Company Mail API routes expose full REDO 3-message threads and isolate employees
    const devEmp = EMPLOYEES.find((e) => e.email === 'dev.patel@tejaskpai.com')
    const app = createApp({
      getDb: () => db,
      getSystemDb: () => db,
      verifyToken: async (token) => {
        if (token === 'admin-token') return { id: ADMIN_ID, email: ADMIN_ACCOUNT_EMAIL }
        if (token === 'dev-token') return { id: devEmp.id, email: devEmp.email }
        throw new Error('Unauthorized')
      },
    })

    const adminInbox = await request(app)
      .get('/api/mail/messages?folder=Inbox&limit=100')
      .set('Authorization', 'Bearer admin-token')
    expect(adminInbox.status).toBe(200)
    expect(adminInbox.body.items).toHaveLength(24)

    const redoSearch = await request(app)
      .get('/api/mail/messages?folder=Sent&search=REDO&limit=100')
      .set('Authorization', 'Bearer admin-token')
    expect(redoSearch.status).toBe(200)
    expect(redoSearch.body.items.length).toBeGreaterThanOrEqual(8)

    const devOverview = await request(app)
      .get('/api/mail/mailbox')
      .set('Authorization', 'Bearer dev-token')
    expect(devOverview.status).toBe(200)
    expect(devOverview.body.counts.Inbox).toBe(2)
    expect(devOverview.body.counts.Sent).toBe(3)

    const devSent = await request(app)
      .get('/api/mail/messages?folder=Sent&limit=25')
      .set('Authorization', 'Bearer dev-token')
    const redoItem = devSent.body.items.find((i) => i.message.subject.includes('REDO Required'))
    const redoThread = await request(app)
      .get(`/api/mail/messages/${redoItem.id}`)
      .set('Authorization', 'Bearer dev-token')
    expect(redoThread.status).toBe(200)
    expect(redoThread.body.thread).toHaveLength(3)
    expect(redoThread.body.thread[0].message.from_email).toBe('dev.patel@tejaskpai.com')
    expect(redoThread.body.thread[1].message.from_email).toBe(ADMIN_ACCOUNT_EMAIL)
    expect(redoThread.body.thread[2].message.from_email).toBe('dev.patel@tejaskpai.com')
  })
})
