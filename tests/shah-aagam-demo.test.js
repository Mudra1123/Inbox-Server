import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import {
  buildShahAagamInternalMailDataset,
  DEMO_TIMEZONE,
  SHAH_AAGAM_COLLEAGUES,
  SHAH_AAGAM_EMPLOYEE,
  seedShahAagamDemo,
} from '../server/data/shahAagamDemo2026.js'
import {
  isLocalSupabaseHost,
  loadSeedEnvironment,
  resolveDemoSeedTarget,
} from '../server/scripts/seed-shah-aagam-demo.js'

const SHAH_USER_ID = '75247376-f177-4672-ade6-79c93e231c50'
const SHAH_MAILBOX_ID = '8fafde72-9f8b-4212-b41e-946207d3342a'
const ADMIN_USER_ID = '11111111-1111-4111-8111-111111111111'
const ADMIN_MAILBOX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const REAL_CONV_ID = '33333333-3333-4333-8333-333333333333'
const REAL_EMAIL_ID = '44444444-4444-4444-8444-444444444444'
const PRIOR_INTERNAL_MSG_ID = '55555555-5555-4555-8555-555555555555'

const EXPECTED_SCHEDULE = [
  { monthKey: '2026-01', sentDate: '2026-01-08', replyDate: '2026-01-09', colleagueEmail: 'riya.mehta@tejaskpai.com' },
  { monthKey: '2026-02', sentDate: '2026-02-05', replyDate: '2026-02-06', colleagueEmail: 'aarav.joshi@tejaskpai.com' },
  { monthKey: '2026-03', sentDate: '2026-03-04', replyDate: '2026-03-05', colleagueEmail: 'kunal.desai@tejaskpai.com' },
  { monthKey: '2026-04', sentDate: '2026-04-06', replyDate: '2026-04-07', colleagueEmail: 'dev.patel@tejaskpai.com' },
  { monthKey: '2026-05', sentDate: '2026-05-05', replyDate: '2026-05-06', colleagueEmail: 'nisha.shah@tejaskpai.com' },
  { monthKey: '2026-06', sentDate: '2026-06-08', replyDate: '2026-06-09', colleagueEmail: 'kunal.desai@tejaskpai.com' },
  { monthKey: '2026-07', sentDate: '2026-07-06', replyDate: '2026-07-07', colleagueEmail: 'aarav.joshi@tejaskpai.com' },
  { monthKey: '2026-08', sentDate: '2026-08-05', replyDate: '2026-08-06', colleagueEmail: 'dev.patel@tejaskpai.com' },
  { monthKey: '2026-09', sentDate: '2026-09-07', replyDate: '2026-09-08', colleagueEmail: 'nisha.shah@tejaskpai.com' },
  { monthKey: '2026-10', sentDate: '2026-10-06', replyDate: '2026-10-07', colleagueEmail: 'riya.mehta@tejaskpai.com' },
  { monthKey: '2026-11', sentDate: '2026-11-05', replyDate: '2026-11-06', colleagueEmail: 'dev.patel@tejaskpai.com' },
  { monthKey: '2026-12', sentDate: '2026-12-15', replyDate: '2026-12-16', colleagueEmail: 'riya.mehta@tejaskpai.com' },
]

function formatKolkataParts(iso) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DEMO_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso))
  const get = (type) => parts.find((p) => p.type === type)?.value
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    monthKey: `${get('year')}-${get('month')}`,
    time: `${get('hour')}:${get('minute')}`,
  }
}

function createInternalMailDemoStore({ existingClients = [] } = {}) {
  const colleagueEntries = Object.entries(SHAH_AAGAM_COLLEAGUES).map(([key, col], idx) => {
    const userId = `99999999-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`
    const mailboxId = `88888888-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`
    return { key, col, userId, mailboxId }
  })

  const tables = {
    users: [
      {
        id: ADMIN_USER_ID,
        email: 'admin@tejaskpai.com',
        full_name: 'Portal Admin',
        role: 'admin',
        job_title: 'Director',
        avatar_initials: 'PA',
        is_active: true,
      },
      {
        id: SHAH_USER_ID,
        email: SHAH_AAGAM_EMPLOYEE.email,
        full_name: SHAH_AAGAM_EMPLOYEE.full_name,
        role: 'employee',
        job_title: SHAH_AAGAM_EMPLOYEE.job_title,
        avatar_initials: 'SA',
        is_active: true,
      },
      ...colleagueEntries.map(({ col, userId }) => ({
        id: userId,
        email: col.email,
        full_name: col.full_name,
        role: 'employee',
        job_title: col.role_title,
        avatar_initials: col.full_name
          .split(' ')
          .map((p) => p[0])
          .join('')
          .slice(0, 2)
          .toUpperCase(),
        is_active: true,
      })),
    ],
    clients: [...existingClients],
    leads: [],
    conversations: [
      {
        id: REAL_CONV_ID,
        client_id: null,
        gmail_thread_id: 'gmail-thread-live-1',
        subject: 'Live Gmail Thread',
        snippet: 'Real synchronized Gmail message',
        channel: 'email',
        last_message_at: '2026-06-15T12:00:00Z',
        message_count: 1,
      },
    ],
    emails: [
      {
        id: REAL_EMAIL_ID,
        conversation_id: REAL_CONV_ID,
        gmail_message_id: 'gmail-msg-live-1',
        subject: 'Live Gmail Thread',
        from_email: 'external.client@example.ca',
      },
    ],
    mail_server_settings: [
      {
        setting_key: 'default',
        default_domain: 'tejaskpai.com',
        default_quota_bytes: 5368709120,
        transport_mode: 'internal_only',
        external_sending_enabled: false,
        external_receiving_enabled: false,
        allow_employee_external_send: false,
        inbound_routing_mode: 'disabled',
        tls_verified: false,
        connection_status: 'Internal Only',
      },
    ],
    internal_mailboxes: [
      {
        id: ADMIN_MAILBOX_ID,
        user_id: ADMIN_USER_ID,
        display_name: 'Portal Admin',
        account_type: 'admin',
        email_address: 'admin@tejaskpai.com',
        domain: 'tejaskpai.com',
        status: 'active',
        quota_bytes: 5368709120,
      },
      {
        id: SHAH_MAILBOX_ID,
        user_id: SHAH_USER_ID,
        display_name: SHAH_AAGAM_EMPLOYEE.full_name,
        account_type: 'employee',
        email_address: SHAH_AAGAM_EMPLOYEE.email,
        domain: 'tejaskpai.com',
        status: 'active',
        quota_bytes: 5368709120,
      },
      ...colleagueEntries.map(({ col, userId, mailboxId }) => ({
        id: mailboxId,
        user_id: userId,
        display_name: col.full_name,
        account_type: 'employee',
        email_address: col.email,
        domain: 'tejaskpai.com',
        status: 'active',
        quota_bytes: 5368709120,
      })),
    ],
    mail_messages: [
      {
        id: PRIOR_INTERNAL_MSG_ID,
        thread_id: '66666666-6666-4666-8666-666666666666',
        parent_message_id: null,
        sender_mailbox_id: ADMIN_MAILBOX_ID,
        sender_user_id: ADMIN_USER_ID,
        from_name: 'Portal Admin',
        from_email: 'admin@tejaskpai.com',
        to_emails: ['riya.mehta@tejaskpai.com'],
        cc_emails: [],
        subject: 'Pre-existing Internal Note',
        snippet: 'Do not touch unrelated internal messages',
        body_text: 'Unrelated internal message',
        body_html: null,
        raw_size_bytes: 25,
        source_channel: 'internal',
        status: 'sent',
        is_draft: false,
        sent_at: '2026-01-02T09:00:00Z',
        created_at: '2026-01-02T09:00:00Z',
      },
    ],
    mail_mailbox_items: [
      {
        id: '77777777-7777-4777-8777-777777777777',
        mailbox_id: ADMIN_MAILBOX_ID,
        message_id: PRIOR_INTERNAL_MSG_ID,
        folder: 'Sent',
        recipient_role: 'sender',
        is_unread: false,
        is_starred: false,
        is_archived: false,
        created_at: '2026-01-02T09:00:00Z',
      },
    ],
    mail_attachments: [],
    mail_deliveries: [
      {
        id: '12121212-1212-4121-8121-121212121212',
        message_id: PRIOR_INTERNAL_MSG_ID,
        recipient_mailbox_id: colleagueEntries[0].mailboxId,
        recipient_email: 'riya.mehta@tejaskpai.com',
        delivery_scope: 'internal',
        delivery_channel: 'internal_portal',
        idempotency_key: 'existing-internal-message-key',
        status: 'sent',
        attempts: 1,
        provider_message_id: null,
        delivered_at: '2026-01-02T09:00:00Z',
        created_at: '2026-01-02T09:00:00Z',
      },
    ],
  }

  function matchOrCondition(row, expr) {
    const clauses = expr.split(',')
    return clauses.some((clause) => {
      const m = clause.trim().match(/^([a-zA-Z0-9_]+)\.ilike\.%(.*)\%$/)
      if (!m) return false
      const val = row[m[1]]
      const needle = m[2].toLowerCase()
      if (Array.isArray(val)) return val.some((entry) => String(entry).toLowerCase().includes(needle))
      return String(val || '').toLowerCase().includes(needle)
    })
  }

  function hydrate(table, row) {
    const copy = { ...row }
    if (table === 'mail_mailbox_items') {
      const msg = tables.mail_messages.find((m) => m.id === row.message_id)
      copy.message = msg ? { ...msg } : null
    }
    return copy
  }

  const db = {
    from: (table) => {
      const filters = []
      const orders = []
      let rangeSlice = null
      let limitVal = null
      let mode = 'select'
      let upsertRows = null

      const apply = () => {
        let rows = (tables[table] || []).map((r) => hydrate(table, r))
        for (const f of filters) {
          if (f.type === 'eq') rows = rows.filter((r) => r[f.col] === f.val)
          if (f.type === 'neq') rows = rows.filter((r) => r[f.col] !== f.val)
          if (f.type === 'ilike') {
            rows = rows.filter((r) => String(r[f.col] || '').toLowerCase() === String(f.val || '').toLowerCase())
          }
          if (f.type === 'in') {
            const set = new Set(f.vals.map((v) => String(v).toLowerCase()))
            rows = rows.filter((r) => set.has(String(r[f.col] || '').toLowerCase()))
          }
          if (f.type === 'or') {
            rows = rows.filter((r) => matchOrCondition(r, f.expr))
          }
        }
        if (orders.length > 0) {
          rows.sort((a, b) => {
            for (const o of orders) {
              const av = String(a[o.col] || '')
              const bv = String(b[o.col] || '')
              const cmp = o.ascending ? av.localeCompare(bv) : bv.localeCompare(av)
              if (cmp !== 0) return cmp
            }
            return 0
          })
        }
        if (rangeSlice) rows = rows.slice(rangeSlice[0], rangeSlice[1] + 1)
        if (limitVal != null) rows = rows.slice(0, limitVal)
        return rows
      }

      const execute = async () => {
        if (mode === 'upsert') {
          const list = Array.isArray(upsertRows) ? upsertRows : [upsertRows]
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
        select() {
          return qb
        },
        upsert(rows) {
          mode = 'upsert'
          upsertRows = rows
          return qb
        },
        eq(col, val) {
          filters.push({ type: 'eq', col, val })
          return qb
        },
        neq(col, val) {
          filters.push({ type: 'neq', col, val })
          return qb
        },
        ilike(col, val) {
          filters.push({ type: 'ilike', col, val })
          return qb
        },
        in(col, vals) {
          filters.push({ type: 'in', col, vals })
          return qb
        },
        or(expr) {
          filters.push({ type: 'or', expr })
          return qb
        },
        order(col, opts = {}) {
          orders.push({ col, ascending: opts.ascending !== false })
          return qb
        },
        range(from, to) {
          rangeSlice = [from, to]
          return qb
        },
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
    async rpc(fnName, args = {}) {
      if (fnName === 'check_mail_rate_limit') {
        return { data: { allowed: true, retry_after_seconds: 0 }, error: null }
      }
      if (fnName === 'get_mailbox_storage_usage') {
        const mb = tables.internal_mailboxes.find((m) => m.id === args.p_mailbox_id)
        if (!mb) return { data: null, error: { code: 'P0002', message: 'Mailbox not found' } }
        const msgIds = new Set(
          tables.mail_mailbox_items.filter((i) => i.mailbox_id === mb.id).map((i) => i.message_id)
        )
        const messageBytes = tables.mail_messages
          .filter((m) => msgIds.has(m.id))
          .reduce((s, m) => s + Number(m.raw_size_bytes || 0), 0)
        return {
          data: {
            mailbox_id: mb.id,
            status: mb.status,
            quota_bytes: mb.quota_bytes,
            message_bytes: messageBytes,
            attachment_bytes: 0,
            reserved_bytes: 0,
            used_bytes: messageBytes,
            available_bytes: Math.max(0, mb.quota_bytes - messageBytes),
            percent_used: Math.round((messageBytes / mb.quota_bytes) * 10000) / 100,
          },
          error: null,
        }
      }
      return { data: null, error: { code: '42883', message: `Unsupported test RPC ${fnName}` } }
    },
  }

  return { db, tables, colleagueEntries }
}

describe('Shah Aagam 2026 employee-to-employee internal mail demo', () => {
  it('builds 12 chronological threads (24 messages, 48 mailbox items) strictly for existing employees', async () => {
    const { db, tables, colleagueEntries } = createInternalMailDemoStore()

    const firstRun = await seedShahAagamDemo(db)
    expect(firstRun.dry_run).toBe(false)
    expect(firstRun.threads_count).toBe(12)
    expect(firstRun.messages_count).toBe(24)
    expect(firstRun.mailbox_items_count).toBe(48)
    expect(firstRun.deliveries_count).toBe(24)

    // Idempotent second run creates zero duplicates
    const secondRun = await seedShahAagamDemo(db)
    expect(secondRun.threads_count).toBe(12)
    expect(secondRun.messages_count).toBe(24)

    // Shah Aagam NEVER added to public.clients and Gmail archives + prior internal mail stay intact
    expect(tables.clients).toHaveLength(0)
    expect(tables.conversations).toHaveLength(1)
    expect(tables.emails).toHaveLength(1)
    expect(tables.mail_messages.some((m) => m.id === PRIOR_INTERNAL_MSG_ID)).toBe(true)
    expect(tables.mail_messages).toHaveLength(25)

    // Verify exact schedule, Asia/Kolkata 10:30 AM / 2:15 PM times, and bidirectional flow
    const shahMessages = tables.mail_messages.filter((m) => m.id !== PRIOR_INTERNAL_MSG_ID)
    expect(shahMessages).toHaveLength(24)

    const byThread = new Map()
    for (const msg of shahMessages) {
      expect(msg.source_channel).toBe('internal')
      expect(msg.external_provider_event_id).toBeNull()
      expect(msg.is_draft).toBe(false)
      expect(msg.status).toBe('sent')
      if (!byThread.has(msg.thread_id)) byThread.set(msg.thread_id, [])
      byThread.get(msg.thread_id).push(msg)
    }

    expect(byThread.size).toBe(12)
    const sortedThreads = [...byThread.values()]
      .map((pair) => [...pair].sort((a, b) => new Date(a.sent_at) - new Date(b.sent_at)))
      .sort((a, b) => new Date(a[0].sent_at) - new Date(b[0].sent_at))

    EXPECTED_SCHEDULE.forEach((exp, idx) => {
      const [msg1, msg2] = sortedThreads[idx]
      const p1 = formatKolkataParts(msg1.sent_at)
      const p2 = formatKolkataParts(msg2.sent_at)

      expect(p1.monthKey).toBe(exp.monthKey)
      expect(p1.date).toBe(exp.sentDate)
      expect(p1.time).toBe('10:30')

      expect(p2.date).toBe(exp.replyDate)
      expect(p2.time).toBe('14:15')

      expect(msg1.from_email).toBe(SHAH_AAGAM_EMPLOYEE.email)
      expect(msg1.to_emails).toEqual([exp.colleagueEmail])
      expect(msg2.from_email).toBe(exp.colleagueEmail)
      expect(msg2.to_emails).toEqual([SHAH_AAGAM_EMPLOYEE.email])
      expect(msg2.parent_message_id).toBe(msg1.id)
      expect(msg2.subject).toBe(`Re: ${msg1.subject}`)
    })

    // Expose via real Company Mail API endpoints for Shah Aagam & colleagues
    const riyaEntry = colleagueEntries.find((c) => c.col.email === 'riya.mehta@tejaskpai.com')
    const app = createApp({
      getDb: () => db,
      getSystemDb: () => db,
      verifyToken: async (token) => {
        if (token === 'shah-token') return { id: SHAH_USER_ID, email: SHAH_AAGAM_EMPLOYEE.email }
        if (token === 'riya-token') return { id: riyaEntry.userId, email: riyaEntry.col.email }
        throw new Error('Invalid token')
      },
    })

    const shahOverview = await request(app)
      .get('/api/mail/mailbox')
      .set('Authorization', 'Bearer shah-token')
    expect(shahOverview.status).toBe(200)
    expect(shahOverview.body.mailbox.email_address).toBe(SHAH_AAGAM_EMPLOYEE.email)
    expect(shahOverview.body.counts.Inbox).toBe(12)
    expect(shahOverview.body.counts.Sent).toBe(12)

    const shahInbox = await request(app)
      .get('/api/mail/messages?folder=Inbox&limit=25')
      .set('Authorization', 'Bearer shah-token')
    expect(shahInbox.status).toBe(200)
    expect(shahInbox.body.items).toHaveLength(12)
    expect(shahInbox.body.items.every((m) => m.message.to_emails.includes(SHAH_AAGAM_EMPLOYEE.email))).toBe(true)

    const shahSent = await request(app)
      .get('/api/mail/messages?folder=Sent&limit=25')
      .set('Authorization', 'Bearer shah-token')
    expect(shahSent.status).toBe(200)
    expect(shahSent.body.items).toHaveLength(12)
    expect(shahSent.body.items.every((m) => m.message.from_email === SHAH_AAGAM_EMPLOYEE.email)).toBe(true)

    // Search by colleague name, email, and subject
    const searchName = await request(app)
      .get('/api/mail/messages?folder=Sent&search=Riya%20Mehta')
      .set('Authorization', 'Bearer shah-token')
    expect(searchName.status).toBe(200)
    expect(searchName.body.items.length).toBe(3)

    const searchEmail = await request(app)
      .get('/api/mail/messages?folder=Inbox&search=aarav.joshi@tejaskpai.com')
      .set('Authorization', 'Bearer shah-token')
    expect(searchEmail.status).toBe(200)
    expect(searchEmail.body.items).toHaveLength(2)

    const searchSubject = await request(app)
      .get('/api/mail/messages?folder=Sent&search=Regression')
      .set('Authorization', 'Bearer shah-token')
    expect(searchSubject.status).toBe(200)
    expect(searchSubject.body.items.some((m) => m.message.subject.includes('QA Testing'))).toBe(true)

    // Thread detail returns both sent + reply in chronological order
    const janSentItem = shahSent.body.items.find((m) => m.message.subject.includes('2026 Project Planning'))
    const threadRes = await request(app)
      .get(`/api/mail/messages/${janSentItem.id}`)
      .set('Authorization', 'Bearer shah-token')
    expect(threadRes.status).toBe(200)
    expect(threadRes.body.thread).toHaveLength(2)
    expect(threadRes.body.thread[0].message.from_email).toBe(SHAH_AAGAM_EMPLOYEE.email)
    expect(threadRes.body.thread[1].message.from_email).toBe('riya.mehta@tejaskpai.com')
    expect(new Date(threadRes.body.thread[0].message.sent_at).getTime()).toBeLessThan(
      new Date(threadRes.body.thread[1].message.sent_at).getTime()
    )

    // Colleague Riya Mehta sees only her own 3 threads and cannot access Dev's private thread
    const riyaOverview = await request(app)
      .get('/api/mail/mailbox')
      .set('Authorization', 'Bearer riya-token')
    expect(riyaOverview.status).toBe(200)
    expect(riyaOverview.body.counts.Inbox).toBe(3)
    expect(riyaOverview.body.counts.Sent).toBe(3)

    const devItemForShah = shahSent.body.items.find((m) => m.message.to_emails.includes('dev.patel@tejaskpai.com'))
    const crossColleagueRes = await request(app)
      .get(`/api/mail/messages/${devItemForShah.id}`)
      .set('Authorization', 'Bearer riya-token')
    expect([403, 404]).toContain(crossColleagueRes.status)
  })

  it('refuses seeding if shah.aagam@tejaskpai.com exists in public.clients and enforces CLI safety guards', async () => {
    const { db } = createInternalMailDemoStore({
      existingClients: [
        {
          id: crypto.randomUUID(),
          client_code: 'CL-OLD',
          name: 'Shah Aagam',
          email: 'shah.aagam@tejaskpai.com',
          is_demo: true,
        },
      ],
    })

    await expect(seedShahAagamDemo(db)).rejects.toThrow('Found existing client record(s)')

    const scriptPath = path.resolve('server/scripts/seed-shah-aagam-demo.js')
    const dryRunOut = execFileSync(process.execPath, [scriptPath, '--dry-run'], { encoding: 'utf8' })
    expect(dryRunOut).toContain('Dry-run preview for Shah Aagam 2026 internal employee mail')
    expect(dryRunOut).toContain('role=employee')
    expect(dryRunOut).toContain('Threads: 12, Messages: 24, Mailbox items: 48')

    expect(() => execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', stdio: 'pipe' })).toThrow()

    expect(loadSeedEnvironment()).toContain('.env')
    expect(isLocalSupabaseHost('http://127.0.0.1:54321')).toBe(true)
    expect(isLocalSupabaseHost('https://lbhyzgkriyitlufeaxzo.supabase.co')).toBe(false)

    const prodBlocked = resolveDemoSeedTarget({
      SUPABASE_URL: 'https://lbhyzgkriyitlufeaxzo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
    })
    expect(prodBlocked.ok).toBe(false)
    expect(prodBlocked.blockedProductionTarget).toBe(true)

    const explicitAuthorizedLive = resolveDemoSeedTarget(
      {
        SUPABASE_URL: 'https://lbhyzgkriyitlufeaxzo.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
      },
      { allowAuthorizedLiveDemo: true }
    )
    expect(explicitAuthorizedLive.ok).toBe(true)
    expect(explicitAuthorizedLive.source).toBe('SUPABASE_URL (authorized live demo)')

    const sqlPath = path.resolve('supabase/seed_shah_aagam_2026_demo.sql')
    expect(fs.existsSync(sqlPath)).toBe(true)
    const sqlText = fs.readFileSync(sqlPath, 'utf8')
    expect(sqlText).toContain('shah.aagam@tejaskpai.com')
    expect(sqlText).toContain('internal_mailboxes')
    expect(sqlText).toContain('mail_messages')
    expect(sqlText).toContain('mail_mailbox_items')
    expect(sqlText).toContain('mail_deliveries')
    expect(sqlText).toContain('10:30:00+05:30')
    expect(sqlText).toContain('14:15:00+05:30')
    for (const emp of Object.values(SHAH_AAGAM_COLLEAGUES)) {
      expect(sqlText).toContain(emp.email)
      expect(sqlText).toContain(emp.full_name)
    }
  })
})
