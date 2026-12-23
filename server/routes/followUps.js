import express from 'express'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { followUpCreateSchema, followUpUpdateSchema, validateBody } from '../utils/validation.js'
import { assertValidInternalAssignee } from '../utils/assignees.js'
import { canUserAccessClient } from './clients.js'
import { canAccessProjectDocuments } from './projects.js'

function canUserAccessFollowUp(user, fu) {
  if (!user || !user.is_active || !fu) return false
  if (user.role === 'admin') return true
  if (user.role !== 'employee') return false
  // Reassigned client revokes access immediately even if employee previously worked on the follow-up
  if (fu.client && !canUserAccessClient(user, fu.client)) return false
  if (fu.assigned_employee_id === user.id) return true
  if (fu.client && canUserAccessClient(user, fu.client)) return true
  if (fu.project && canAccessProjectDocuments(user, fu.project)) return true
  return false
}

export function createFollowUpsRouter({ getDb, requireAuth }) {
  const router = express.Router()
  router.use('/follow-ups', requireAuth)

  router.get('/follow-ups', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { status, bucket, client_id, assigned_employee_id, search } = req.query
    const today = new Date().toISOString().slice(0, 10)

    let query = db
      .from('follow_ups')
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email, assigned_employee_id),
        project:projects(id, project_code, name, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)),
        assigned_employee:users!follow_ups_assigned_employee_id_fkey(id, full_name, avatar_initials)
      `)
      .order('due_date', { ascending: true })

    if (status && status !== 'All') query = query.eq('status', status)
    if (client_id) query = query.eq('client_id', client_id)
    if (assigned_employee_id) query = query.eq('assigned_employee_id', assigned_employee_id)

    const { data, error } = await query
    if (error) throw mapSupabaseError(error, 'Failed to fetch follow-ups')

    let list = (data || [])
      .filter((f) => canUserAccessFollowUp(req.user, f))
      .map((f) => ({
        ...f,
        is_overdue: f.status === 'Pending' && f.due_date < today,
      }))

    if (bucket === 'overdue') {
      list = list.filter((f) => f.status === 'Pending' && f.due_date < today)
    } else if (bucket === 'upcoming') {
      list = list.filter((f) => f.status === 'Pending' && f.due_date >= today)
    } else if (bucket === 'completed') {
      list = list.filter((f) => f.status === 'Completed')
    }

    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase()
      list = list.filter((f) =>
        [f.title, f.description, f.client?.company_name, f.client?.name, f.project?.name, f.assigned_employee?.full_name]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    }

    res.json({ follow_ups: list })
  }))

  router.post('/follow-ups', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(followUpCreateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: targetClient, error: clientErr } = await db
      .from('clients')
      .select('id, assigned_employee_id')
      .eq('id', parsed.data.client_id)
      .single()
    if (clientErr) throw mapSupabaseError(clientErr, 'Client not found')
    if (!canUserAccessClient(req.user, targetClient)) {
      throw new HttpError(403, 'You are not authorized to schedule follow-ups for this client.')
    }

    if (parsed.data.project_id) {
      const { data: targetProj, error: projErr } = await db
        .from('projects')
        .select('id, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)')
        .eq('id', parsed.data.project_id)
        .single()
      if (projErr) throw mapSupabaseError(projErr, 'Project not found')
      if (!canAccessProjectDocuments(req.user, targetProj)) {
        throw new HttpError(403, 'You are not authorized to schedule follow-ups for this project.')
      }
    }

    if (
      req.user.role !== 'admin' &&
      parsed.data.assigned_employee_id &&
      parsed.data.assigned_employee_id !== req.user.id
    ) {
      throw new HttpError(403, 'Employees can only schedule follow-ups assigned to themselves.')
    }

    const assignedEmployeeId =
      req.user.role === 'admin' ? (parsed.data.assigned_employee_id || req.user.id) : req.user.id
    await assertValidInternalAssignee(db, assignedEmployeeId)

    const payload = {
      ...parsed.data,
      assigned_employee_id: assignedEmployeeId,
      created_by: req.user.id,
    }

    let { data, error } = await db
      .from('follow_ups')
      .insert(payload)
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email),
        project:projects(id, project_code, name),
        assigned_employee:users!follow_ups_assigned_employee_id_fkey(id, full_name, avatar_initials)
      `)
      .single()

    if (error && (error.code === '42703' || error.code === 'PGRST204' || /column .*item_type/i.test(String(error.message || '')))) {
      const { item_type, ...basePayload } = payload
      const retry = await db
        .from('follow_ups')
        .insert(basePayload)
        .select(`
          *,
          client:clients(id, client_code, name, company_name, email),
          project:projects(id, project_code, name),
          assigned_employee:users!follow_ups_assigned_employee_id_fkey(id, full_name, avatar_initials)
        `)
        .single()
      data = retry.data
      error = retry.error
    }

    if (error) throw mapSupabaseError(error, 'Failed to schedule follow-up')

    await logActivity(db, {
      actor: req.user,
      action: 'follow_up.created',
      entityType: 'follow_up',
      entityId: data.id,
      summary: `Scheduled follow-up "${data.title}" due ${data.due_date}`,
    })

    res.status(201).json({ follow_up: data })
  }))

  router.put('/follow-ups/:id', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(followUpUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: existing, error: fetchErr } = await db
      .from('follow_ups')
      .select(`
        *,
        client:clients(id, assigned_employee_id),
        project:projects(id, assigned_employee_id, created_by, client:clients(id, assigned_employee_id))
      `)
      .eq('id', req.params.id)
      .single()
    if (fetchErr) throw mapSupabaseError(fetchErr, 'Follow-up not found')
    if (!canUserAccessFollowUp(req.user, existing)) {
      throw new HttpError(403, 'You are not authorized to modify this follow-up.')
    }
    if (req.user.role !== 'admin') {
      if ('client_id' in parsed.data && parsed.data.client_id && parsed.data.client_id !== existing.client_id) {
        throw new HttpError(403, 'Employees cannot change the client on a follow-up.')
      }
      if ('project_id' in parsed.data && parsed.data.project_id !== undefined && parsed.data.project_id !== existing.project_id) {
        throw new HttpError(403, 'Employees cannot change the project on a follow-up.')
      }
      if (
        'assigned_employee_id' in parsed.data &&
        parsed.data.assigned_employee_id &&
        parsed.data.assigned_employee_id !== existing.assigned_employee_id
      ) {
        throw new HttpError(403, 'Employees cannot reassign follow-ups to another team member.')
      }
    }

    if ('assigned_employee_id' in parsed.data && parsed.data.assigned_employee_id) {
      await assertValidInternalAssignee(db, parsed.data.assigned_employee_id)
    }

    const patch = { ...parsed.data }
    if (req.user.role !== 'admin') {
      delete patch.client_id
      delete patch.project_id
      delete patch.assigned_employee_id
      delete patch.is_demo
    }
    if (patch.status === 'Completed') {
      patch.completed_at = new Date().toISOString()
      patch.completed_by = req.user.id
    } else if (patch.status === 'Pending') {
      patch.completed_at = null
      patch.completed_by = null
    }

    let { data, error } = await db
      .from('follow_ups')
      .update(patch)
      .eq('id', req.params.id)
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email),
        project:projects(id, project_code, name),
        assigned_employee:users!follow_ups_assigned_employee_id_fkey(id, full_name, avatar_initials)
      `)
      .single()

    if (error && (error.code === '42703' || error.code === 'PGRST204' || /column .*item_type/i.test(String(error.message || '')))) {
      const { item_type, ...basePatch } = patch
      const retry = await db
        .from('follow_ups')
        .update(basePatch)
        .eq('id', req.params.id)
        .select(`
          *,
          client:clients(id, client_code, name, company_name, email),
          project:projects(id, project_code, name),
          assigned_employee:users!follow_ups_assigned_employee_id_fkey(id, full_name, avatar_initials)
        `)
        .single()
      data = retry.data
      error = retry.error
    }

    if (error) throw mapSupabaseError(error, 'Failed to update follow-up')

    await logActivity(db, {
      actor: req.user,
      action: patch.status === 'Completed' ? 'follow_up.completed' : 'follow_up.updated',
      entityType: 'follow_up',
      entityId: data.id,
      summary: `${patch.status === 'Completed' ? 'Completed' : 'Updated'} follow-up "${data.title}"`,
    })

    res.json({ follow_up: data })
  }))

  return router
}
