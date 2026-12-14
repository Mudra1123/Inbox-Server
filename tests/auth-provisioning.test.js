import { describe, expect, it } from 'vitest'
import express from 'express'
import request from 'supertest'
import { createAuthMiddleware } from '../server/middleware/auth.js'

function createUsersTestDb(initialUsers = []) {
  const users = [...initialUsers]
  return {
    users,
    db: {
      from: (table) => {
        if (table !== 'users') throw new Error(`Unexpected table ${table}`)
        let mode = 'select'
        let filterId = null
        let insertPayload = null

        const builder = {
          select() { return builder },
          eq(col, val) {
            if (col === 'id') filterId = val
            return builder
          },
          insert(row) {
            mode = 'insert'
            insertPayload = row
            return builder
          },
          maybeSingle: async () => ({
            data: users.find((u) => u.id === filterId) || null,
            error: null,
          }),
          single: async () => {
            if (mode === 'insert') {
              users.push(insertPayload)
              return { data: insertPayload, error: null }
            }
            return { data: users.find((u) => u.id === filterId) || null, error: null }
          },
        }
        return builder
      },
    },
  }
}

describe('Signup & role provisioning security', () => {
  it('defaults new unprovisioned public signup to inactive employee (never admin, never active)', async () => {
    const { users, db } = createUsersTestDb()

    const { requireAuth } = createAuthMiddleware({
      getDb: () => db,
      verifyToken: async () => ({
        id: '99999999-9999-4999-8999-999999999999',
        email: 'public.signup@example.com',
        user_metadata: { full_name: 'Public Signup', role: 'admin' },
      }),
    })

    const app = express()
    app.get('/me', requireAuth, (req, res) => res.json({ user: req.user }))

    const res = await request(app)
      .get('/me')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(403)
    expect(users).toHaveLength(1)
    expect(users[0].role).toBe('employee')
    expect(users[0].is_active).toBe(false)
  })

  it('preserves existing legitimate active accounts and blocks future client roles from internal CRM routes', async () => {
    const existingAdminId = '11111111-1111-4111-8111-111111111111'
    const existingEmpId = '22222222-2222-4222-8222-222222222222'
    const clientUserId = '33333333-3333-4333-8333-333333333333'

    const { db } = createUsersTestDb([
      { id: existingAdminId, email: 'admin@northstar.ca', full_name: 'Admin', role: 'admin', is_active: true },
      { id: existingEmpId, email: 'emp@northstar.ca', full_name: 'Employee', role: 'employee', is_active: true },
      { id: clientUserId, email: 'client@maple.ca', full_name: 'Client Portal User', role: 'client', is_active: true },
    ])

    const tokenMap = {
      'admin-tok': { id: existingAdminId, email: 'admin@northstar.ca' },
      'emp-tok': { id: existingEmpId, email: 'emp@northstar.ca' },
      'client-tok': { id: clientUserId, email: 'client@maple.ca' },
    }

    const { requireAuth } = createAuthMiddleware({
      getDb: () => db,
      verifyToken: async (t) => tokenMap[t] || null,
    })

    const app = express()
    app.get('/me', requireAuth, (req, res) => res.json({ user: req.user }))
    app.get('/crm-clients', requireAuth, (req, res) => res.json({ ok: true, user_id: req.user.id }))

    const adminRes = await request(app).get('/me').set('Authorization', 'Bearer admin-tok')
    expect(adminRes.status).toBe(200)
    expect(adminRes.body.user.is_active).toBe(true)

    const empRes = await request(app).get('/me').set('Authorization', 'Bearer emp-tok')
    expect(empRes.status).toBe(200)
    expect(empRes.body.user.is_active).toBe(true)

    const clientMeRes = await request(app).get('/me').set('Authorization', 'Bearer client-tok')
    expect(clientMeRes.status).toBe(200)

    const empCrmRes = await request(app).get('/crm-clients').set('Authorization', 'Bearer emp-tok')
    expect(empCrmRes.status).toBe(200)

    const unauthRes = await request(app).get('/crm-clients')
    expect(unauthRes.status).toBe(401)
  })
})
