import express from 'express'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { communicationCreateSchema, communicationUpdateSchema, validateBody } from '../utils/validation.js'
import { canUserAccessClient } from './clients.js'
import { canAccessProjectDocuments } from './projects.js'

function canUserAccessCommunication(user, comm) {
  return Boolean(user && user.is_active && comm)
}

export function createCommunicationsRouter({ getDb, requireAuth }) {
  const router = express.Router()
  router.use('/communications', requireAuth)

  router.get('/communications', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { client_id, project_id, employee_id, type, month, search } = req.query

    let query = db
      .from('communication_logs')
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email, assigned_employee_id),
        project:projects(id, project_code, name, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)),
        employee:users!communication_logs_employee_id_fkey(id, full_name, avatar_initials)
      `)
      .order('occurred_at', { ascending: false })

    if (client_id) query = query.eq('client_id', client_id)
    if (project_id) query = query.eq('project_id', project_id)
    if (employee_id) query = query.eq('employee_id', employee_id)
    if (type && type !== 'All') query = query.eq('communication_type', type)

    const { data, error } = await query
    if (error) throw mapSupabaseError(error, 'Failed to fetch communication history')

    let list = (data || []).filter((c) => canUserAccessCommunication(req.user, c))
    if (month) {
      const mPrefix = String(month)
      list = list.filter((c) => (c.occurred_at || '').startsWith(mPrefix))
    }
    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase()
      list = list.filter((c) =>
        [
          c.subject,
          c.description,
          c.communication_type,
          c.client?.company_name,
          c.client?.name,
          c.project?.name,
          c.employee?.full_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    }

    res.json({ communications: list })
  }))

  router.post('/communications', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(communicationCreateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: targetClient, error: clientErr } = await db
      .from('clients')
      .select('id, assigned_employee_id')
      .eq('id', parsed.data.client_id)
      .single()
    if (clientErr) throw mapSupabaseError(clientErr, 'Client not found')

    const payload = {
      ...parsed.data,
      employee_id: parsed.data.employee_id || req.user.id,
      occurred_at: parsed.data.occurred_at || new Date().toISOString(),
    }

    const { data, error } = await db
      .from('communication_logs')
      .insert(payload)
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email),
        project:projects(id, project_code, name),
        employee:users!communication_logs_employee_id_fkey(id, full_name, avatar_initials)
      `)
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to log communication')

    let createdFollowUp = null
    if (data.follow_up_required && data.follow_up_date) {
      const { data: fu } = await db
        .from('follow_ups')
        .insert({
          client_id: data.client_id,
          project_id: data.project_id || null,
          communication_log_id: data.id,
          assigned_employee_id: data.employee_id || req.user.id,
          title: `Follow up: ${data.subject}`,
          description: `Scheduled from ${data.communication_type} log.`,
          due_date: data.follow_up_date,
          status: 'Pending',
          is_demo: Boolean(data.is_demo),
          created_by: req.user.id,
        })
        .select('*')
        .single()
      createdFollowUp = fu || null
    }

    await logActivity(db, {
      actor: req.user,
      action: 'communication.created',
      entityType: 'communication_log',
      entityId: data.id,
      summary: `Logged ${data.communication_type} with ${data.client?.company_name || 'client'}: ${data.subject}`,
    })

    res.status(201).json({ communication: data, follow_up: createdFollowUp })
  }))

  router.put('/communications/:id', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(communicationUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: existing, error: fetchErr } = await db
      .from('communication_logs')
      .select(`
        *,
        client:clients(id, assigned_employee_id),
        project:projects(id, assigned_employee_id, created_by, client:clients(id, assigned_employee_id))
      `)
      .eq('id', req.params.id)
      .single()
    if (fetchErr) throw mapSupabaseError(fetchErr, 'Communication log not found')
    if (!canUserAccessCommunication(req.user, existing)) {
      throw new HttpError(403, 'You are not authorized to modify this communication log.')
    }

    const { data, error } = await db
      .from('communication_logs')
      .update(parsed.data)
      .eq('id', req.params.id)
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email),
        project:projects(id, project_code, name),
        employee:users!communication_logs_employee_id_fkey(id, full_name, avatar_initials)
      `)
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to update communication log')

    await logActivity(db, {
      actor: req.user,
      action: 'communication.updated',
      entityType: 'communication_log',
      entityId: data.id,
      summary: `Updated communication log: ${data.subject}`,
    })

    res.json({ communication: data })
  }))

  return router
}
