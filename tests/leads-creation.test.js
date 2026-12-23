import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import { buildLeadPayload, LeadModal, LeadsPage, validateLeadForm } from '../src/components/LeadsView.jsx'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const INACTIVE_USER_ID = '22222222-2222-4222-8222-222222222222'

function createLeadStore({ failInsert = false } = {}) {
  const tables = {
    users: [
      { id: USER_ID, email: 'emp@tejaskpai.com', full_name: 'Mudra Patel', role: 'employee', avatar_initials: 'MP', is_active: true },
      { id: INACTIVE_USER_ID, email: 'inactive@tejaskpai.com', full_name: 'Inactive User', role: 'employee', avatar_initials: 'IU', is_active: false },
    ],
    leads: [],
    activity_logs: [],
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
    insert(data) { this.op = 'insert'; this.payload = Array.isArray(data) ? data : [data]; return this }
    eq(col, val) { this.filters.push((r) => r[col] === val); return this }
    order() { return this }
    single() { this.expectSingle = 'single'; return this }
    maybeSingle() { this.expectSingle = 'maybe'; return this }

    async _exec() {
      const list = tables[this.table] || []
      if (this.op === 'insert') {
        if (this.table === 'leads' && failInsert) {
          return { data: null, error: { code: 'XX000', message: 'Simulated database insert outage' } }
        }
        const inserted = []
        for (const item of this.payload) {
          if (
            this.table === 'leads' &&
            list.some(
              (l) =>
                l.email.toLowerCase() === String(item.email).toLowerCase() &&
                !['Converted', 'Active Client'].includes(l.status)
            )
          ) {
            return {
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint "idx_leads_email_lower_uniq"' },
            }
          }
          const row = {
            id: item.id || crypto.randomUUID(),
            lead_code: item.lead_code || `LD-${1001 + list.length}`,
            created_at: new Date().toISOString(),
            ...item,
          }
          list.push(row)
          const assignee = tables.users.find((u) => u.id === row.assigned_employee_id) || null
          inserted.push(
            this.table === 'leads'
              ? { ...row, assigned_employee: assignee }
              : row
          )
        }
        return { data: this.expectSingle ? inserted[0] : inserted, error: null }
      }

      const matched = list
        .filter((r) => this.filters.every((f) => f(r)))
        .map((r) => {
          if (this.table === 'leads') {
            return { ...r, assigned_employee: tables.users.find((u) => u.id === r.assigned_employee_id) || null }
          }
          return r
        })
      if (this.expectSingle === 'single') {
        if (!matched.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: matched[0], error: null }
      }
      if (this.expectSingle === 'maybe') {
        return { data: matched[0] || null, error: null }
      }
      return { data: matched, error: null }
    }

    then(resolve, reject) { return this._exec().then(resolve, reject) }
  }

  return {
    tables,
    db: { from: (t) => new QueryBuilder(t) },
    verifyToken: async (tok) => (tok === 'emp-token' ? { id: USER_ID, email: 'emp@tejaskpai.com' } : null),
  }
}

describe('Add Lead Workflow, Validation, Persistence & UI Guardrails', () => {
  it('validates required fields, email format, and normalizes lead payload cleanly', () => {
    expect(validateLeadForm({ contact_name: '', company_name: 'Maple Co', email: 'a@b.ca' })).toContain('Contact name')
    expect(validateLeadForm({ contact_name: 'Chloe', company_name: 'A', email: 'a@b.ca' })).toContain('Company name')
    expect(validateLeadForm({ contact_name: 'Chloe', company_name: 'Maple Co', email: '' })).toContain('Email address')
    expect(validateLeadForm({ contact_name: 'Chloe', company_name: 'Maple Co', email: 'invalid-email' })).toContain('valid email')
    expect(validateLeadForm({ contact_name: 'Chloe', company_name: 'Maple Co', email: 'chloe@maple.ca', estimated_value: '-10' })).toContain('Estimated value')

    expect(
      validateLeadForm({
        contact_name: 'Chloe Bouchard',
        company_name: 'Maple Systems',
        email: 'chloe@maple.ca',
        estimated_value: '',
        follow_up_date: '2026-05-15',
      })
    ).toBe('')

    const payload = buildLeadPayload({
      contact_name: '  Chloe Bouchard  ',
      company_name: '  Maple Systems ',
      email: ' Chloe@Maple.CA ',
      phone: '   ',
      estimated_value: '',
      follow_up_date: '',
      assigned_employee_id: USER_ID,
      source: 'Referral',
    })
    expect(payload).toEqual({
      contact_name: 'Chloe Bouchard',
      company_name: 'Maple Systems',
      email: 'chloe@maple.ca',
      alternative_email: null,
      phone: null,
      country: 'Canada',
      city: null,
      company_address: null,
      client_type: 'Corporate',
      status: 'New Lead',
      source: 'Referral',
      estimated_value: null,
      follow_up_date: null,
      assigned_employee_id: USER_ID,
      communication_notes: null,
    })
  })

  it('creates leads cleanly, rejects missing/invalid/duplicate payloads, surfaces DB failures, and returns persisted leads on refresh', async () => {
    const store = createLeadStore()
    const app = createApp({
      getDb: () => store.db,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    // Missing required fields
    const missingRes = await request(app)
      .post('/api/leads')
      .set('Authorization', 'Bearer emp-token')
      .send({ company_name: 'Maple Systems', email: 'chloe@maple.ca' })
    expect(missingRes.status).toBe(400)

    // Invalid email address
    const badEmailRes = await request(app)
      .post('/api/leads')
      .set('Authorization', 'Bearer emp-token')
      .send({ contact_name: 'Chloe Bouchard', company_name: 'Maple Systems', email: 'not-valid' })
    expect(badEmailRes.status).toBe(400)

    // Employee cannot assign lead to another user (returns 403)
    const badAssigneeRes = await request(app)
      .post('/api/leads')
      .set('Authorization', 'Bearer emp-token')
      .send({
        contact_name: 'Chloe Bouchard',
        company_name: 'Maple Systems',
        email: 'chloe@maple.ca',
        assigned_employee_id: INACTIVE_USER_ID,
      })
    expect(badAssigneeRes.status).toBe(403)

    // Valid lead creation
    const validRes = await request(app)
      .post('/api/leads')
      .set('Authorization', 'Bearer emp-token')
      .send({
        contact_name: 'Chloe Bouchard',
        company_name: 'Maple Systems',
        email: 'chloe@maple.ca',
        city: 'Montreal',
        estimated_value: 7500,
      })
    expect(validRes.status).toBe(201)
    expect(validRes.body.lead.contact_name).toBe('Chloe Bouchard')
    expect(validRes.body.lead.created_by).toBe(USER_ID)
    expect(validRes.body.lead.assigned_employee_id).toBe(USER_ID)

    // Duplicate email rejected cleanly with 409
    const dupRes = await request(app)
      .post('/api/leads')
      .set('Authorization', 'Bearer emp-token')
      .send({
        contact_name: 'Chloe Duplicate',
        company_name: 'Maple Systems',
        email: 'CHLOE@maple.ca',
      })
    expect(dupRes.status).toBe(409)
    expect(dupRes.body.error).toContain('already exists')

    // Refreshing Leads page / GET /api/leads returns persisted lead
    const listRes = await request(app)
      .get('/api/leads')
      .set('Authorization', 'Bearer emp-token')
    expect(listRes.status).toBe(200)
    expect(listRes.body.leads).toHaveLength(1)
    expect(listRes.body.leads[0].email).toBe('chloe@maple.ca')

    // Simulated DB insert failure propagates cleanly without swallowing error
    const failingStore = createLeadStore({ failInsert: true })
    const failingApp = createApp({
      getDb: () => failingStore.db,
      verifyToken: failingStore.verifyToken,
      supabaseConfigured: true,
    })
    const dbErrRes = await request(failingApp)
      .post('/api/leads')
      .set('Authorization', 'Bearer emp-token')
      .send({
        contact_name: 'Chloe Bouchard',
        company_name: 'Maple Systems',
        email: 'chloe@maple.ca',
      })
    expect(dbErrRes.status).toBe(400)
    expect(dbErrRes.body.error).toContain('Simulated database insert outage')
  })

  it('recovers when lead_code_seq lacks authenticated USAGE while still enforcing RLS and duplicate checks', async () => {
    const store = createLeadStore()
    const seqDeniedDb = {
      from: (table) => {
        const qb = store.db.from(table)
        const origInsert = qb.insert.bind(qb)
        qb.insert = (data) => {
          const rows = Array.isArray(data) ? data : [data]
          if (table === 'leads' && rows.some((r) => !r.lead_code)) {
            return {
              select() { return this },
              single() { return this },
              then(resolve) {
                return resolve({
                  data: null,
                  error: { code: '42501', message: 'permission denied for sequence lead_code_seq' },
                })
              },
            }
          }
          return origInsert(data)
        }
        return qb
      },
    }

    const app = createApp({
      getDb: () => seqDeniedDb,
      getSystemDb: () => store.db,
      verifyToken: store.verifyToken,
      supabaseConfigured: true,
    })

    const res = await request(app)
      .post('/api/leads')
      .set('Authorization', 'Bearer emp-token')
      .send({
        contact_name: 'Chloe Richard',
        company_name: 'MapleLeaf Inc',
        email: 'Chloe.maple@gmail.com',
        status: 'Interested',
        estimated_value: 5000,
      })

    expect(res.status).toBe(201)
    expect(res.body.lead.lead_code).toBe('LD-1001')
    expect(res.body.lead.created_by).toBe(USER_ID)
  })

  it('renders LeadModal with safe form semantics, active assignee default, duplicate-submit guard, and LeadsPage display', () => {
    const modalHtml = renderToStaticMarkup(
      React.createElement(LeadModal, {
        initial: {},
        users: [
          { id: INACTIVE_USER_ID, full_name: 'Inactive User', is_active: false },
          { id: USER_ID, full_name: 'Mudra Patel', is_active: true },
        ],
        currentUser: { id: USER_ID, full_name: 'Mudra Patel', is_active: true },
        onClose: () => {},
        onSaved: async () => {},
        notify: () => {},
      })
    )
    expect(modalHtml).toContain('novalidate=""')
    expect(modalHtml).toContain('type="submit"')
    expect(modalHtml).toContain('Mudra Patel')
    expect(modalHtml).not.toContain('Inactive User')

    const leadsSrc = fs.readFileSync(path.resolve('src/components/LeadsView.jsx'), 'utf8')
    expect(leadsSrc).toContain('e.preventDefault()')
    expect(leadsSrc).toContain('if (submittingRef.current || saving) return')

    const appSrc = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8')
    expect(appSrc).toMatch(/import\s*\{[\s\S]*\bCheck\b[\s\S]*\}\s*from\s*['"]lucide-react['"]/)
    expect(appSrc).toContain('<Check size={16} />')

    const pageHtml = renderToStaticMarkup(
      React.createElement(LeadsPage, {
        leads: [
          {
            id: 'lead-1',
            lead_code: 'LD-1001',
            contact_name: 'Chloe Bouchard',
            company_name: 'Maple Systems',
            email: 'chloe@maple.ca',
            country: 'Canada',
            city: 'Montreal',
            status: 'New Lead',
            estimated_value: 7500,
            assigned_employee: { full_name: 'Mudra Patel' },
          },
        ],
        users: [{ id: USER_ID, full_name: 'Mudra Patel', is_active: true }],
        currentUser: { id: USER_ID, full_name: 'Mudra Patel', is_active: true },
        query: '',
        onRefresh: async () => {},
        notify: () => {},
      })
    )
    expect(pageHtml).toContain('Chloe Bouchard')
    expect(pageHtml).toContain('Maple Systems')
    expect(pageHtml).toContain('LD-1001')
  })
})
