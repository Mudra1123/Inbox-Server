import express from 'express'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { clientCreateSchema, clientEmailLookupSchema, clientUpdateSchema, validateBody } from '../utils/validation.js'
import { assertValidInternalAssignee } from '../utils/assignees.js'
import {
  canUserAccessConversation,
  canUserAccessEmail,
  loadAccessibleProjectLinkContext,
} from './inbox.js'
import { canAccessProjectDocuments } from './projects.js'

const COMPLETED_PROJECT_STATUSES = new Set(['Completed', 'Delivered'])
const PENDING_PROJECT_STATUSES = new Set(['New', 'Assigned', 'On Hold'])
const ONGOING_PROJECT_STATUSES = new Set(['In Progress', 'Waiting for Client', 'Under Review', 'Revision Required'])

const PRE_014_STATUS_MAP = {
  'New Lead': 'Lead',
  Negotiation: 'Interested',
  Converted: 'Active',
  'Active Client': 'Active',
}

function isMissingClientUnifiedColumnError(error) {
  if (!error) return false
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    /column .* does not exist/i.test(String(error.message || ''))
  )
}

function isPre014ClientSchemaError(error) {
  if (!error) return false
  return isMissingClientUnifiedColumnError(error) || error.code === '23514'
}

function sanitizeOrFilterEmail(email) {
  return String(email || '').trim().toLowerCase().replace(/[,()]/g, '')
}

function buildPre014ClientFallback(payload) {
  const { lead_source, estimated_value, follow_up_date, ...rest } = payload
  const mappedStatus = rest.status ? (PRE_014_STATUS_MAP[rest.status] || rest.status) : rest.status
  return mappedStatus !== undefined ? { ...rest, status: mappedStatus } : rest
}

export function canUserAccessClient(user, client) {
  if (!user || !user.is_active || !client) return false
  if (user.role === 'admin') return true
  if (user.role === 'employee') {
    return client.assigned_employee_id === user.id
  }
  return false
}

export function createClientsRouter({ getDb, requireAuth, requireAdmin }) {
  const router = express.Router()
  router.use('/clients', requireAuth)
  const adminOnly = requireAdmin || ((req, res, next) => {
    if (req.user?.role !== 'admin') return next(new HttpError(403, 'Administrator access required.'))
    return next()
  })

  router.get('/clients', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { status, search, assigned_employee_id, client_type, country } = req.query

    let query = db
      .from('clients')
      .select('*, assigned_employee:users!clients_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
      .order('created_at', { ascending: false })

    if (status && status !== 'All') {
      if (status === 'Leads') {
        query = query.in('status', ['Lead', 'Contacted', 'Interested'])
      } else {
        query = query.eq('status', status)
      }
    }
    if (assigned_employee_id) query = query.eq('assigned_employee_id', assigned_employee_id)
    if (client_type && client_type !== 'All') query = query.eq('client_type', client_type)
    if (country && country !== 'All') query = query.eq('country', country)

    const { data: clients, error } = await query
    if (error) throw mapSupabaseError(error, 'Failed to fetch clients')

    const authorizedClients = (clients || []).filter((c) => canUserAccessClient(req.user, c))
    const authorizedClientMap = new Map(authorizedClients.map((c) => [c.id, c]))

    const [{ data: projects }, { data: comms }, { data: convs }] = await Promise.all([
      db.from('projects').select('id, client_id, status, assigned_employee_id, created_by'),
      db.from('communication_logs').select('id, client_id, occurred_at').order('occurred_at', { ascending: false }),
      db.from('conversations').select('id, client_id, last_message_at').order('last_message_at', { ascending: false }),
    ])

    const projectCounts = new Map()
    for (const p of projects || []) {
      const parentClient = authorizedClientMap.get(p.client_id)
      if (!parentClient || !canAccessProjectDocuments(req.user, { ...p, client: parentClient })) continue
      const entry = projectCounts.get(p.client_id) || { total: 0, completed: 0, ongoing: 0, pending: 0 }
      entry.total += 1
      if (COMPLETED_PROJECT_STATUSES.has(p.status)) entry.completed += 1
      else if (PENDING_PROJECT_STATUSES.has(p.status)) entry.pending += 1
      else if (ONGOING_PROJECT_STATUSES.has(p.status)) entry.ongoing += 1
      projectCounts.set(p.client_id, entry)
    }

    const lastCommMap = new Map()
    const commCountMap = new Map()
    for (const c of comms || []) {
      if (!authorizedClientMap.has(c.client_id)) continue
      commCountMap.set(c.client_id, (commCountMap.get(c.client_id) || 0) + 1)
      if (!lastCommMap.has(c.client_id)) lastCommMap.set(c.client_id, c.occurred_at)
    }

    const convCountMap = new Map()
    for (const cv of convs || []) {
      if (!cv.client_id || !authorizedClientMap.has(cv.client_id)) continue
      convCountMap.set(cv.client_id, (convCountMap.get(cv.client_id) || 0) + 1)
      const prev = lastCommMap.get(cv.client_id)
      if (cv.last_message_at && (!prev || cv.last_message_at > prev)) {
        lastCommMap.set(cv.client_id, cv.last_message_at)
      }
    }

    let enriched = authorizedClients.map((c) => {
      const counts = projectCounts.get(c.id) || { total: 0, completed: 0, ongoing: 0, pending: 0 }
      return {
        ...c,
        project_stats: counts,
        total_projects: counts.total,
        total_conversations: (convCountMap.get(c.id) || 0) + (commCountMap.get(c.id) || 0),
        last_communication_date: lastCommMap.get(c.id) || null,
      }
    })

    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase()
      enriched = enriched.filter((c) =>
        [c.client_code, c.name, c.company_name, c.email, c.alternative_email, c.city, c.country, c.client_type]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    }

    res.json({ clients: enriched })
  }))

  router.post('/clients', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(clientCreateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    if (
      req.user.role !== 'admin' &&
      parsed.data.assigned_employee_id &&
      parsed.data.assigned_employee_id !== req.user.id
    ) {
      throw new HttpError(403, 'Employees can only create clients assigned to themselves.')
    }
    const assignedEmployeeId =
      req.user.role === 'admin' ? (parsed.data.assigned_employee_id || req.user.id) : req.user.id
    await assertValidInternalAssignee(db, assignedEmployeeId)

    const payload = {
      ...parsed.data,
      assigned_employee_id: assignedEmployeeId,
      date_added: parsed.data.date_added || new Date().toISOString().slice(0, 10),
      created_by: req.user.id,
    }

    // Prevent duplicate client by primary or alternative email without leaking
    // confidential company names belonging to another employee's client (H-1).
    const safePrimaryEmail = sanitizeOrFilterEmail(payload.email)
    const { data: existing } = await db
      .from('clients')
      .select('id')
      .or(`email.ilike.${safePrimaryEmail},alternative_email.ilike.${safePrimaryEmail}`)
      .limit(1)

    if (existing && existing.length > 0) {
      throw new HttpError(409, 'A client with this email address already exists.')
    }

    if (payload.alternative_email) {
      const safeAltEmail = sanitizeOrFilterEmail(payload.alternative_email)
      const { data: existingAlt } = await db
        .from('clients')
        .select('id')
        .or(`email.ilike.${safeAltEmail},alternative_email.ilike.${safeAltEmail}`)
        .limit(1)
      if (existingAlt && existingAlt.length > 0) {
        throw new HttpError(409, 'A client with this alternative email address already exists.')
      }
    }

    let { data, error } = await db
      .from('clients')
      .insert(payload)
      .select('*, assigned_employee:users!clients_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
      .single()

    // Defensive fallback if Migration 014 unified lead columns or status enum updates are not yet in live DB
    if (error && isPre014ClientSchemaError(error)) {
      const retry = await db
        .from('clients')
        .insert(buildPre014ClientFallback(payload))
        .select('*, assigned_employee:users!clients_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
        .single()
      data = retry.data
      error = retry.error
    }

    if (error?.code === '23505') {
      throw new HttpError(409, 'A client with this email address already exists.')
    }
    if (error) throw mapSupabaseError(error, 'Failed to create client')

    await logActivity(db, {
      actor: req.user,
      action: 'client.created',
      entityType: 'client',
      entityId: data.id,
      summary: `Added client ${data.name} (${data.company_name})`,
    })

    res.status(201).json({ client: data })
  }))

  router.post('/clients/match-email', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(clientEmailLookupSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const safeEmail = sanitizeOrFilterEmail(parsed.data.email)
    const db = getDb(req.accessToken)
    const { data, error } = await db
      .from('clients')
      .select('id, client_code, name, company_name, email, alternative_email, status, assigned_employee_id')
      .or(`email.ilike.${safeEmail},alternative_email.ilike.${safeEmail}`)
      .limit(1)
      .maybeSingle()

    if (error) throw mapSupabaseError(error, 'Failed to match client by email')
    const authorizedMatch = data && canUserAccessClient(req.user, data) ? data : null
    res.json({ matched: Boolean(authorizedMatch), client: authorizedMatch })
  }))

  router.get('/clients/:id', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { id } = req.params

    const { data: client, error } = await db
      .from('clients')
      .select('*, assigned_employee:users!clients_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
      .eq('id', id)
      .single()
    if (error) throw mapSupabaseError(error, 'Client not found')
    if (!canUserAccessClient(req.user, client)) {
      throw new HttpError(403, 'You are not authorized to access this client.')
    }

    const [
      { data: projects },
      { data: communications },
      { data: followUps },
      { data: conversations },
      { data: emails },
      { accessibleConversationIds },
    ] = await Promise.all([
      db
        .from('projects')
        .select('*, assigned_employee:users!projects_assigned_employee_id_fkey(id, full_name, avatar_initials)')
        .eq('client_id', id)
        .order('assigned_date', { ascending: false }),
      db
        .from('communication_logs')
        .select('*, employee:users!communication_logs_employee_id_fkey(id, full_name, avatar_initials), project:projects(id, project_code, name)')
        .eq('client_id', id)
        .order('occurred_at', { ascending: false }),
      db
        .from('follow_ups')
        .select('*, assigned_employee:users!follow_ups_assigned_employee_id_fkey(id, full_name, avatar_initials), project:projects(id, project_code, name)')
        .eq('client_id', id)
        .order('due_date', { ascending: true }),
      db
        .from('conversations')
        .select('*')
        .eq('client_id', id)
        .order('last_message_at', { ascending: false }),
      db
        .from('emails')
        .select('*')
        .eq('client_id', id)
        .order('sent_at', { ascending: false }),
      loadAccessibleProjectLinkContext(db, req.user),
    ])

    const clientContext = { id: client.id, assigned_employee_id: client.assigned_employee_id }
    const authorizedEmails = (emails || []).filter((em) =>
      canUserAccessEmail(req.user, { ...em, client: em.client || clientContext }, accessibleConversationIds)
    )
    const emailsByConv = new Map()
    for (const em of authorizedEmails) {
      const arr = emailsByConv.get(em.conversation_id) || []
      arr.push({ ...em, client: em.client || clientContext })
      emailsByConv.set(em.conversation_id, arr)
    }
    const authorizedConversations = (conversations || []).filter((conv) =>
      canUserAccessConversation(
        req.user,
        { ...conv, client: conv.client || clientContext },
        emailsByConv.get(conv.id) || [],
        accessibleConversationIds
      )
    )

    const projList = projects || []
    const stats = {
      total_projects: projList.length,
      completed_projects: projList.filter((p) => COMPLETED_PROJECT_STATUSES.has(p.status)).length,
      ongoing_projects: projList.filter((p) => ONGOING_PROJECT_STATUSES.has(p.status)).length,
      pending_projects: projList.filter((p) => PENDING_PROJECT_STATUSES.has(p.status)).length,
      total_conversations: authorizedConversations.length + (communications || []).length,
      email_thread_count: authorizedConversations.length,
      last_communication_date:
        (communications || [])[0]?.occurred_at ||
        authorizedEmails[0]?.sent_at ||
        null,
    }

    res.json({
      client,
      stats,
      projects: projList,
      communications: communications || [],
      follow_ups: followUps || [],
      conversations: authorizedConversations,
      emails: authorizedEmails,
    })
  }))

  router.put('/clients/:id', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(clientUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: existing, error: fetchErr } = await db
      .from('clients')
      .select('*')
      .eq('id', req.params.id)
      .single()
    if (fetchErr) throw mapSupabaseError(fetchErr, 'Client not found')
    if (!canUserAccessClient(req.user, existing)) {
      throw new HttpError(403, 'You are not authorized to modify this client.')
    }

    if (
      req.user.role !== 'admin' &&
      'assigned_employee_id' in parsed.data &&
      parsed.data.assigned_employee_id !== existing.assigned_employee_id
    ) {
      throw new HttpError(403, 'Employees cannot reassign clients to another team member.')
    }
    if ('assigned_employee_id' in parsed.data && parsed.data.assigned_employee_id) {
      await assertValidInternalAssignee(db, parsed.data.assigned_employee_id)
    }

    const updateFields = { ...parsed.data }
    if (req.user.role !== 'admin') {
      delete updateFields.assigned_employee_id
      delete updateFields.is_demo
    }

    if (updateFields.email && updateFields.email.toLowerCase() !== String(existing.email || '').toLowerCase()) {
      const safePrimary = sanitizeOrFilterEmail(updateFields.email)
      const { data: dupPrimary } = await db
        .from('clients')
        .select('id')
        .or(`email.ilike.${safePrimary},alternative_email.ilike.${safePrimary}`)
        .limit(2)
      if ((dupPrimary || []).some((c) => c.id !== existing.id)) {
        throw new HttpError(409, 'A client with this email address already exists.')
      }
    }
    if (
      updateFields.alternative_email &&
      updateFields.alternative_email.toLowerCase() !== String(existing.alternative_email || '').toLowerCase()
    ) {
      const safeAlt = sanitizeOrFilterEmail(updateFields.alternative_email)
      const { data: dupAlt } = await db
        .from('clients')
        .select('id')
        .or(`email.ilike.${safeAlt},alternative_email.ilike.${safeAlt}`)
        .limit(2)
      if ((dupAlt || []).some((c) => c.id !== existing.id)) {
        throw new HttpError(409, 'A client with this alternative email address already exists.')
      }
    }

    let { data, error } = await db
      .from('clients')
      .update(updateFields)
      .eq('id', req.params.id)
      .select('*, assigned_employee:users!clients_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
      .single()

    if (error && isPre014ClientSchemaError(error)) {
      const fallbackPatch = buildPre014ClientFallback(updateFields)
      if (Object.keys(fallbackPatch).length > 0) {
        const retry = await db
          .from('clients')
          .update(fallbackPatch)
          .eq('id', req.params.id)
          .select('*, assigned_employee:users!clients_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
          .single()
        data = retry.data
        error = retry.error
      }
    }
    if (error?.code === '23505') {
      throw new HttpError(409, 'A client with this email address already exists.')
    }
    if (error) throw mapSupabaseError(error, 'Failed to update client')

    await logActivity(db, {
      actor: req.user,
      action: parsed.data.status === 'Archived' ? 'client.archived' : 'client.updated',
      entityType: 'client',
      entityId: data.id,
      summary: `Updated client ${data.name} (${data.company_name})`,
      metadata: parsed.data,
    })

    res.json({ client: data })
  }))

  router.delete('/clients/:id', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data: existing } = await db.from('clients').select('id, name, company_name').eq('id', req.params.id).maybeSingle()
    if (!existing) throw new HttpError(404, 'Client not found')

    const { error } = await db.from('clients').delete().eq('id', req.params.id)
    if (error) throw mapSupabaseError(error, 'Failed to delete client')

    await logActivity(db, {
      actor: req.user,
      action: 'client.deleted',
      entityType: 'client',
      entityId: existing.id,
      summary: `Deleted client ${existing.name} (${existing.company_name})`,
    })

    res.json({ deleted: true, id: req.params.id })
  }))

  return router
}
