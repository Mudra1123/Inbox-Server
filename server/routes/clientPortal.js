import express from 'express'
import { env } from '../config/env.js'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { clientPortalLinkSchema, validateBody } from '../utils/validation.js'

const SANITIZED_CLIENT_COLS = 'id, client_code, name, company_name, email, country, city, phone, company_address, client_type, status, date_added'
const SANITIZED_PROJECT_COLS = 'id, project_code, name, client_id, description, category, assigned_date, start_date, deadline, delivery_date, priority, status, progress, final_delivery_link'
const SANITIZED_UPDATE_COLS = 'id, project_id, status_before, status_after, progress_percent, update_text, is_client_visible, created_at'
const SANITIZED_DOC_COLS = 'id, project_id, file_name, mime_type, size_bytes, storage_bucket, storage_path, is_client_visible, created_at'

function sanitizeClientRow(c) {
  if (!c) return null
  return {
    id: c.id,
    client_code: c.client_code,
    name: c.name,
    company_name: c.company_name,
    email: c.email,
    country: c.country,
    city: c.city,
    phone: c.phone,
    company_address: c.company_address,
    client_type: c.client_type,
    status: c.status,
    date_added: c.date_added,
  }
}

function sanitizeProjectRow(p) {
  return {
    id: p.id,
    project_code: p.project_code,
    name: p.name,
    client_id: p.client_id,
    description: p.description,
    category: p.category,
    assigned_date: p.assigned_date,
    start_date: p.start_date,
    deadline: p.deadline,
    delivery_date: p.delivery_date,
    priority: p.priority,
    status: p.status,
    progress: p.progress,
    final_delivery_link: p.final_delivery_link,
  }
}

function sanitizeUpdateRow(u) {
  return {
    id: u.id,
    project_id: u.project_id,
    status_before: u.status_before,
    status_after: u.status_after,
    progress_percent: u.progress_percent,
    update_text: u.update_text,
    created_at: u.created_at,
  }
}

function sanitizeDocRow(d) {
  return {
    id: d.id,
    project_id: d.project_id,
    file_name: d.file_name,
    mime_type: d.mime_type,
    size_bytes: d.size_bytes,
    created_at: d.created_at,
  }
}

async function resolveLinkedClientIds(db, userId) {
  const { data: links, error } = await db
    .from('client_portal_users')
    .select('client_id, is_active')
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })

  if (error) throw mapSupabaseError(error, 'Failed to resolve client portal mapping')
  const ids = (links || []).filter((l) => l.is_active && l.client_id).map((l) => l.client_id)
  if (ids.length === 0) {
    throw new HttpError(403, 'No active client record is linked to this client portal account.')
  }
  return [ids[0]]
}

async function loadSanitizedPortalProfile(db, primaryClientId) {
  if (typeof db.rpc === 'function') {
    const rpcRes = await db.rpc('get_client_portal_profile')
    if (rpcRes?.error) throw mapSupabaseError(rpcRes.error, 'Failed to load client portal profile')
    if (Array.isArray(rpcRes?.data) && rpcRes.data[0]) {
      return sanitizeClientRow(rpcRes.data[0])
    }
  }
  const { data: client, error: cErr } = await db
    .from('clients')
    .select(SANITIZED_CLIENT_COLS)
    .eq('id', primaryClientId)
    .single()
  if (cErr) throw mapSupabaseError(cErr, 'Linked client record not found')
  return sanitizeClientRow(client)
}

async function loadSanitizedPortalProjects(db, linkedClientIds) {
  if (typeof db.rpc === 'function') {
    const rpcRes = await db.rpc('get_client_portal_projects')
    if (rpcRes?.error) throw mapSupabaseError(rpcRes.error, 'Failed to load client portal projects')
    if (Array.isArray(rpcRes?.data)) {
      return rpcRes.data.filter((p) => linkedClientIds.includes(p.client_id)).map(sanitizeProjectRow)
    }
  }
  const { data: projects, error: pErr } = await db
    .from('projects')
    .select(SANITIZED_PROJECT_COLS)
    .in('client_id', linkedClientIds)
    .order('assigned_date', { ascending: false })
  if (pErr) throw mapSupabaseError(pErr, 'Failed to fetch authorized client projects')
  return (projects || []).map(sanitizeProjectRow)
}

async function loadApprovedPortalUpdates(db, projectIds) {
  if (projectIds.length === 0) return []
  if (typeof db.rpc === 'function') {
    const results = await Promise.all(
      projectIds.map((pid) => db.rpc('get_client_portal_project_updates', { p_project_id: pid }))
    )
    const firstErr = results.find((r) => r?.error)?.error
    if (firstErr) throw mapSupabaseError(firstErr, 'Failed to fetch approved project updates')
    if (results.every((r) => Array.isArray(r?.data))) {
      return results.flatMap((r) => r.data).map(sanitizeUpdateRow)
    }
  }
  const { data: updRows, error } = await db
    .from('project_updates')
    .select(SANITIZED_UPDATE_COLS)
    .in('project_id', projectIds)
    .eq('is_client_visible', true)
    .order('created_at', { ascending: false })
  if (error) throw mapSupabaseError(error, 'Failed to fetch approved project updates')
  return (updRows || []).filter((u) => u.is_client_visible === true).map(sanitizeUpdateRow)
}

async function loadApprovedPortalDocuments(db, projectIds) {
  if (projectIds.length === 0) return []
  if (typeof db.rpc === 'function') {
    const results = await Promise.all(
      projectIds.map((pid) => db.rpc('get_client_portal_project_documents', { p_project_id: pid }))
    )
    const firstErr = results.find((r) => r?.error)?.error
    if (firstErr) throw mapSupabaseError(firstErr, 'Failed to fetch approved deliverables')
    if (results.every((r) => Array.isArray(r?.data))) {
      return results.flatMap((r) => r.data).map(sanitizeDocRow)
    }
  }
  const { data: docRows, error } = await db
    .from('project_documents')
    .select(SANITIZED_DOC_COLS)
    .in('project_id', projectIds)
    .eq('is_client_visible', true)
    .order('created_at', { ascending: false })
  if (error) throw mapSupabaseError(error, 'Failed to fetch approved deliverables')
  return (docRows || []).filter((d) => d.is_client_visible === true).map(sanitizeDocRow)
}

export function createClientPortalRouter({ getDb, getSystemDb, getStorage, requireAuth, requireClientRole, requireAdmin }) {
  const router = express.Router()
  const clientGuard = requireClientRole || ((_req, _res, next) => next())

  // Client-scoped portal overview: ONLY linked client profile, projects, approved updates, & approved deliverables.
  router.get('/client-portal/overview', requireAuth, clientGuard, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const linkedClientIds = await resolveLinkedClientIds(db, req.user.id)
    const primaryClientId = linkedClientIds[0]

    const [client, safeProjects] = await Promise.all([
      loadSanitizedPortalProfile(db, primaryClientId),
      loadSanitizedPortalProjects(db, linkedClientIds),
    ])

    const projectIds = safeProjects.map((p) => p.id)
    const [updates, documents] = await Promise.all([
      loadApprovedPortalUpdates(db, projectIds),
      loadApprovedPortalDocuments(db, projectIds),
    ])

    res.json({
      client,
      projects: safeProjects,
      updates,
      documents,
    })
  }))

  router.get('/client-portal/projects/:id', requireAuth, clientGuard, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const linkedClientIds = await resolveLinkedClientIds(db, req.user.id)
    const safeProjects = await loadSanitizedPortalProjects(db, linkedClientIds)
    const project = safeProjects.find((p) => p.id === req.params.id)
    if (!project) {
      throw new HttpError(403, 'You are not authorized to access this project.')
    }

    const [updates, documents] = await Promise.all([
      loadApprovedPortalUpdates(db, [project.id]),
      loadApprovedPortalDocuments(db, [project.id]),
    ])

    res.json({
      project,
      updates,
      documents,
    })
  }))

  router.get('/client-portal/projects/:id/documents/:docId/download', requireAuth, clientGuard, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const linkedClientIds = await resolveLinkedClientIds(db, req.user.id)
    const safeProjects = await loadSanitizedPortalProjects(db, linkedClientIds)
    const project = safeProjects.find((p) => p.id === req.params.id)
    if (!project) {
      throw new HttpError(403, 'You are not authorized to download deliverables for this project.')
    }

    const approvedDocs = await loadApprovedPortalDocuments(db, [project.id])
    const approvedDoc = approvedDocs.find((d) => d.id === req.params.docId)
    if (!approvedDoc) {
      throw new HttpError(403, 'This deliverable does not exist or has not been approved for client viewing.')
    }

    // Narrowly read storage coordinates after verifying client ownership & approval via user-scoped JWT
    const sysDb = getSystemDb ? getSystemDb() : db
    const { data: doc, error: dErr } = await sysDb
      .from('project_documents')
      .select('id, project_id, file_name, storage_bucket, storage_path, is_client_visible')
      .eq('id', req.params.docId)
      .eq('project_id', project.id)
      .single()
    if (dErr) throw mapSupabaseError(dErr, 'Document not found')

    if (doc.is_client_visible !== true) {
      throw new HttpError(403, 'This deliverable has not been approved for client viewing.')
    }

    const expectedBucket = env.storageBucket || 'project-documents'
    if (doc.storage_bucket !== expectedBucket) {
      throw new HttpError(403, 'Deliverable storage bucket is invalid.')
    }

    const pathStr = String(doc.storage_path || '')
    if (!pathStr || pathStr.includes('..') || !pathStr.startsWith(`${project.id}/`) || pathStr.slice(project.id.length + 1).includes('/')) {
      throw new HttpError(403, 'Invalid deliverable storage path.')
    }

    const storage = getStorage ? getStorage() : db.storage
    const { data: signed, error: signErr } = await storage.from(expectedBucket).createSignedUrl(doc.storage_path, 60)
    if (signErr) throw new HttpError(500, `Failed to generate download URL: ${signErr.message}`)

    res.json({ signed_url: signed.signedUrl, file_name: doc.file_name })
  }))

  // Admin-only management of client-user <-> client portal bindings
  router.get('/admin/client-portal-links', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data, error } = await db
      .from('client_portal_users')
      .select(`
        id,
        user_id,
        client_id,
        is_active,
        created_at,
        user:users!client_portal_users_user_id_fkey(id, full_name, email, role, is_active),
        client:clients!client_portal_users_client_id_fkey(id, client_code, company_name, name, email)
      `)
      .order('created_at', { ascending: false })
    if (error) throw mapSupabaseError(error, 'Failed to fetch client portal bindings')
    res.json({ links: data || [] })
  }))

  router.post('/admin/client-portal-links', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
    const parsed = validateBody(clientPortalLinkSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const [{ data: targetUser, error: uErr }, { data: targetClient, error: cErr }] = await Promise.all([
      db.from('users').select('id, email, full_name, role, is_active').eq('id', parsed.data.user_id).single(),
      db.from('clients').select('id, client_code, company_name, name, email').eq('id', parsed.data.client_id).single(),
    ])
    if (uErr || !targetUser) throw new HttpError(404, 'Target user not found')
    if (cErr || !targetClient) throw new HttpError(404, 'Target client not found')
    if (targetUser.role !== 'client') {
      throw new HttpError(400, 'Only users with role="client" can be linked to the Client Portal.')
    }

    // Maintain a single active client portal binding per client user (L-3 consistency)
    await db
      .from('client_portal_users')
      .update({ is_active: false })
      .eq('user_id', targetUser.id)
      .neq('client_id', targetClient.id)

    const { data: link, error } = await db
      .from('client_portal_users')
      .upsert(
        {
          user_id: targetUser.id,
          client_id: targetClient.id,
          is_active: true,
          created_by: req.user.id,
        },
        { onConflict: 'user_id,client_id' }
      )
      .select(`
        id,
        user_id,
        client_id,
        is_active,
        created_at,
        user:users!client_portal_users_user_id_fkey(id, full_name, email, role, is_active),
        client:clients!client_portal_users_client_id_fkey(id, client_code, company_name, name, email)
      `)
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to link client portal user')

    await logActivity(db, {
      actor: req.user,
      action: 'client_portal.linked',
      entityType: 'client_portal_users',
      entityId: link.id,
      summary: `Linked client portal account ${targetUser.email} to ${targetClient.company_name}`,
    })

    res.status(201).json({ link })
  }))

  router.delete('/admin/client-portal-links/:id', requireAuth, requireAdmin, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { error } = await db.from('client_portal_users').delete().eq('id', req.params.id)
    if (error) throw mapSupabaseError(error, 'Failed to remove client portal link')
    res.json({ deleted: true })
  }))

  return router
}
