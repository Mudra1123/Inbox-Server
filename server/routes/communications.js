import express from 'express'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { communicationCreateSchema, communicationUpdateSchema, validateBody } from '../utils/validation.js'
import { assertValidInternalAssignee } from '../utils/assignees.js'
import { canUserAccessClient } from './clients.js'
import { canAccessProjectDocuments } from './projects.js'

function canUserAccessCommunication(user, comm) {
  if (!user || !user.is_active || !comm) return false
  if (user.role === 'admin') return true
  if (user.role !== 'employee') return false
  // Reassigned client revokes access immediately so confidential client notes never leak
  if (comm.client && !canUserAccessClient(user, comm.client)) return false
  if (comm.employee_id === user.id) return true
  if (comm.client && canUserAccessClient(user, comm.client)) return true
  if (comm.project && canAccessProjectDocuments(user, comm.project)) return true
  return false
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
    if (!canUserAccessClient(req.user, targetClient)) {
      throw new HttpError(403, 'You are not authorized to log communications for this client.')
    }

    if (parsed.data.project_id) {
      const { data: targetProj, error: projErr } = await db
        .from('projects')
        .select('id, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)')
        .eq('id', parsed.data.project_id)
        .single()
      if (projErr) throw mapSupabaseError(projErr, 'Project not found')
      if (!canAccessProjectDocuments(req.user, targetProj)) {
        throw new HttpError(403, 'You are not authorized to log communications for this project.')
      }
    }

    if (req.user.role !== 'admin' && parsed.data.employee_id && parsed.data.employee_id !== req.user.id) {
      throw new HttpError(403, 'Employees cannot log communications on behalf of another team member.')
    }

    const payload = {
      ...parsed.data,
      employee_id: req.user.role === 'admin' ? (parsed.data.employee_id || req.user.id) : req.user.id,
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

    if (req.user.role !== 'admin') {
      if ('client_id' in parsed.data && parsed.data.client_id && parsed.data.client_id !== existing.client_id) {
        throw new HttpError(403, 'Employees cannot move communication logs to another client.')
      }
      if ('project_id' in parsed.data && parsed.data.project_id !== undefined && parsed.data.project_id !== existing.project_id) {
        throw new HttpError(403, 'Employees cannot change the project on a communication log.')
      }
      if ('employee_id' in parsed.data && parsed.data.employee_id && parsed.data.employee_id !== existing.employee_id) {
        throw new HttpError(403, 'Employees cannot reassign communication logs to another team member.')
      }
    } else {
      if ('client_id' in parsed.data && parsed.data.client_id && parsed.data.client_id !== existing.client_id) {
        const { data: targetClient, error: clientErr } = await db
          .from('clients')
          .select('id')
          .eq('id', parsed.data.client_id)
          .single()
        if (clientErr || !targetClient) throw mapSupabaseError(clientErr, 'Target client not found')
      }
      if ('project_id' in parsed.data && parsed.data.project_id && parsed.data.project_id !== existing.project_id) {
        const { data: targetProj, error: projErr } = await db
          .from('projects')
          .select('id')
          .eq('id', parsed.data.project_id)
          .single()
        if (projErr || !targetProj) throw mapSupabaseError(projErr, 'Target project not found')
      }
      if ('employee_id' in parsed.data && parsed.data.employee_id) {
        await assertValidInternalAssignee(db, parsed.data.employee_id)
      }
    }

    const updatePatch = { ...parsed.data }
    if (req.user.role !== 'admin') {
      delete updatePatch.client_id
      delete updatePatch.project_id
      delete updatePatch.employee_id
      delete updatePatch.is_demo
    }

    const { data, error } = await db
      .from('communication_logs')
      .update(updatePatch)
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
