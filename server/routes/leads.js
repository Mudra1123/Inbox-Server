import express from 'express'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { leadCreateSchema, leadUpdateSchema, validateBody } from '../utils/validation.js'
import { assertValidInternalAssignee } from '../utils/assignees.js'
import { canUserAccessClient } from './clients.js'

function isSequencePermissionError(error, seqName) {
  if (!error) return false
  const msg = String(error.message || '')
  return error.code === '42501' && new RegExp(`permission denied for sequence\\s+.*${seqName}`, 'i').test(msg)
}

function isUniqueConstraintForColumn(error, column) {
  return error?.code === '23505' && new RegExp(column, 'i').test(String(error.message || ''))
}

async function generateNextCode(sysDb, table, column, prefix, startAt = 1001) {
  const { data, error } = await sysDb.from(table).select(column)
  if (error) throw mapSupabaseError(error, `Failed to determine next ${column}`)
  const pattern = new RegExp(`^${prefix}(\\d+)$`, 'i')
  let maxNum = startAt - 1
  for (const row of data || []) {
    const match = String(row?.[column] || '').trim().match(pattern)
    if (match) {
      const n = Number(match[1])
      if (Number.isFinite(n) && n > maxNum) maxNum = n
    }
  }
  return `${prefix}${maxNum + 1}`
}

async function insertWithSequenceFallback({ db, getSystemDb, table, column, prefix, seqName, payload, selectClause }) {
  let { data, error } = await db.from(table).insert(payload).select(selectClause).single()
  if (error && isSequencePermissionError(error, seqName) && typeof getSystemDb === 'function') {
    const sysDb = getSystemDb()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const fallbackCode = await generateNextCode(sysDb, table, column, prefix)
      const retryPayload = { ...payload, [column]: fallbackCode }
      const retry = await db.from(table).insert(retryPayload).select(selectClause).single()
      data = retry.data
      error = retry.error
      if (!error || !isUniqueConstraintForColumn(error, column)) break
    }
  }
  return { data, error }
}

export function canUserAccessLead(user, lead) {
  if (!user || !user.is_active || !lead) return false
  if (user.role === 'admin') return true
  if (user.role === 'employee') {
    return lead.assigned_employee_id === user.id
  }
  return false
}

export function createLeadsRouter({ getDb, getSystemDb, requireAuth, requireAdmin }) {
  const router = express.Router()
  router.use('/leads', requireAuth)
  const adminOnly = requireAdmin || ((req, res, next) => {
    if (req.user?.role !== 'admin') return next(new HttpError(403, 'Administrator access required.'))
    return next()
  })

  router.get('/leads', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { status, assigned_employee_id, search } = req.query

    let query = db
      .from('leads')
      .select('*, assigned_employee:users!leads_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
      .order('created_at', { ascending: false })

    if (status && status !== 'All') query = query.eq('status', status)
    if (assigned_employee_id) query = query.eq('assigned_employee_id', assigned_employee_id)

    const { data, error } = await query
    if (error) throw mapSupabaseError(error, 'Failed to fetch leads')

    let list = (data || []).filter((l) => canUserAccessLead(req.user, l))
    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase()
      list = list.filter((l) =>
        [l.lead_code, l.contact_name, l.company_name, l.email, l.city, l.source, l.status]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    }

    res.json({ leads: list })
  }))

  router.post('/leads', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(leadCreateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    if (
      req.user.role !== 'admin' &&
      parsed.data.assigned_employee_id &&
      parsed.data.assigned_employee_id !== req.user.id
    ) {
      throw new HttpError(403, 'Employees can only create leads assigned to themselves.')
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

    const { data, error } = await insertWithSequenceFallback({
      db,
      getSystemDb,
      table: 'leads',
      column: 'lead_code',
      prefix: 'LD-',
      seqName: 'lead_code_seq',
      payload,
      selectClause: '*, assigned_employee:users!leads_assigned_employee_id_fkey(id, full_name, email, avatar_initials)',
    })
    if (error) {
      if (error.code === '23505') {
        throw new HttpError(409, 'An active lead with this email address already exists in the pipeline.', { code: error.code })
      }
      throw mapSupabaseError(error, 'Failed to create lead')
    }
    if (!data) {
      throw new HttpError(500, 'Lead creation did not return a saved record.')
    }

    await logActivity(db, {
      actor: req.user,
      action: 'lead.created',
      entityType: 'lead',
      entityId: data.id,
      summary: `Added lead ${data.contact_name} (${data.company_name})`,
    })

    res.status(201).json({ lead: data })
  }))

  router.put('/leads/:id', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(leadUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: existing, error: fetchErr } = await db
      .from('leads')
      .select('*')
      .eq('id', req.params.id)
      .single()
    if (fetchErr) throw mapSupabaseError(fetchErr, 'Lead not found')
    if (!canUserAccessLead(req.user, existing)) {
      throw new HttpError(403, 'You are not authorized to modify this lead.')
    }
    if (
      req.user.role !== 'admin' &&
      'assigned_employee_id' in parsed.data &&
      parsed.data.assigned_employee_id &&
      parsed.data.assigned_employee_id !== existing.assigned_employee_id
    ) {
      throw new HttpError(403, 'Employees cannot reassign leads to another team member.')
    }
    if ('assigned_employee_id' in parsed.data && parsed.data.assigned_employee_id) {
      await assertValidInternalAssignee(db, parsed.data.assigned_employee_id)
    }
    const { data, error } = await db
      .from('leads')
      .update(parsed.data)
      .eq('id', req.params.id)
      .select('*, assigned_employee:users!leads_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
      .single()
    if (error) {
      if (error.code === '23505') {
        throw new HttpError(409, 'An active lead with this email address already exists in the pipeline.', { code: error.code })
      }
      throw mapSupabaseError(error, 'Failed to update lead')
    }

    await logActivity(db, {
      actor: req.user,
      action: 'lead.updated',
      entityType: 'lead',
      entityId: data.id,
      summary: `Updated lead ${data.contact_name} (${data.company_name}) → ${data.status}`,
      metadata: parsed.data,
    })

    res.json({ lead: data })
  }))

  router.post('/leads/:id/convert', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data: lead, error: leadErr } = await db
      .from('leads')
      .select('*')
      .eq('id', req.params.id)
      .single()
    if (leadErr) throw mapSupabaseError(leadErr, 'Lead not found')
    if (!canUserAccessLead(req.user, lead)) {
      throw new HttpError(403, 'You are not authorized to convert this lead.')
    }

    if (lead.converted_client_id) {
      const { data: existingClient } = await db
        .from('clients')
        .select('*')
        .eq('id', lead.converted_client_id)
        .maybeSingle()
      if (existingClient && !canUserAccessClient(req.user, existingClient)) {
        throw new HttpError(403, 'You are not authorized to access the converted client record.')
      }
      return res.json({ lead, client: existingClient, already_converted: true })
    }

    // Check if a client with the same primary or alternative email already exists (avoid duplicates)
    const safeLeadEmail = String(lead.email || '').trim().toLowerCase().replace(/[,()]/g, '')
    const { data: matchedPrimary } = await db
      .from('clients')
      .select('*')
      .or(`email.ilike.${safeLeadEmail},alternative_email.ilike.${safeLeadEmail}`)
      .limit(1)
      .maybeSingle()

    let matchedClient = matchedPrimary
    if (!matchedClient && lead.alternative_email) {
      const safeLeadAlt = String(lead.alternative_email || '').trim().toLowerCase().replace(/[,()]/g, '')
      const { data: matchedAlt } = await db
        .from('clients')
        .select('*')
        .or(`email.ilike.${safeLeadAlt},alternative_email.ilike.${safeLeadAlt}`)
        .limit(1)
        .maybeSingle()
      matchedClient = matchedAlt
    }

    if (matchedClient && !canUserAccessClient(req.user, matchedClient)) {
      throw new HttpError(403, 'A client with this email already exists and is assigned to another team member.')
    }

    let client = matchedClient
    if (!client) {
      const { data: createdClient, error: clientErr } = await insertWithSequenceFallback({
        db,
        getSystemDb,
        table: 'clients',
        column: 'client_code',
        prefix: 'CL-',
        seqName: 'client_code_seq',
        payload: {
          name: lead.contact_name,
          company_name: lead.company_name,
          email: lead.email.toLowerCase(),
          alternative_email: lead.alternative_email || null,
          country: lead.country || 'Canada',
          city: lead.city || null,
          phone: lead.phone || null,
          company_address: lead.company_address || null,
          client_type: lead.client_type || 'Corporate',
          status: 'Active',
          date_added: new Date().toISOString().slice(0, 10),
          assigned_employee_id:
            req.user.role === 'admin' ? (lead.assigned_employee_id || req.user.id) : req.user.id,
          internal_notes: lead.communication_notes || `Converted from lead ${lead.lead_code}`,
          is_demo: Boolean(lead.is_demo),
          created_by: req.user.id,
        },
        selectClause: '*',
      })
      if (clientErr) throw mapSupabaseError(clientErr, 'Failed to create client from lead')
      client = createdClient
    } else if (client.status !== 'Active') {
      const { data: reactivated } = await db
        .from('clients')
        .update({ status: 'Active' })
        .eq('id', client.id)
        .select('*')
        .single()
      if (reactivated) client = reactivated
    }

    const { data: updatedLead, error: updErr } = await db
      .from('leads')
      .update({
        status: 'Converted',
        converted_client_id: client.id,
        converted_at: new Date().toISOString(),
      })
      .eq('id', lead.id)
      .select('*, assigned_employee:users!leads_assigned_employee_id_fkey(id, full_name, email, avatar_initials)')
      .single()
    if (updErr) throw mapSupabaseError(updErr, 'Failed to finalize lead conversion')

    await logActivity(db, {
      actor: req.user,
      action: 'lead.converted',
      entityType: 'lead',
      entityId: updatedLead.id,
      summary: `Converted lead ${lead.contact_name} (${lead.company_name}) into active client ${client.client_code}`,
      metadata: { client_id: client.id },
    })

    res.json({ lead: updatedLead, client })
  }))

  router.delete('/leads/:id', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data: existing } = await db.from('leads').select('id, contact_name, company_name').eq('id', req.params.id).maybeSingle()
    if (!existing) throw new HttpError(404, 'Lead not found')

    const { error } = await db.from('leads').delete().eq('id', req.params.id)
    if (error) throw mapSupabaseError(error, 'Failed to delete lead')

    await logActivity(db, {
      actor: req.user,
      action: 'lead.deleted',
      entityType: 'lead',
      entityId: existing.id,
      summary: `Deleted lead ${existing.contact_name} (${existing.company_name})`,
    })

    res.json({ deleted: true, id: req.params.id })
  }))

  return router
}
