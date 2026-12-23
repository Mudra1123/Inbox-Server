import express from 'express'
import multer from 'multer'
import { env } from '../config/env.js'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import {
  projectCreateSchema,
  projectProgressUpdateSchema,
  projectUpdateSchema,
  validateBody,
} from '../utils/validation.js'
import { assertValidInternalAssignee } from '../utils/assignees.js'
import { canUserAccessClient } from './clients.js'
import { canUserAccessConversation, loadAccessibleProjectLinkContext } from './inbox.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
})

function sanitizeFileName(name) {
  return String(name || 'document')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'document'
}

export function canAccessProjectDocuments(user, project) {
  if (!user || !user.is_active || !project) return false
  if (user.role === 'admin') return true
  if (user.role !== 'employee') return false
  return (
    project.assigned_employee_id === user.id ||
    canUserAccessClient(user, project.client)
  )
}

async function assertProjectEmailLinkAccess(db, user, projectId, conversationId) {
  const [{ data: project, error: projErr }, { data: conv, error: convErr }] =
    await Promise.all([
      db
        .from('projects')
        .select('id, client_id, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)')
        .eq('id', projectId)
        .single(),
      db
        .from('conversations')
        .select('id, client_id, client:clients(id, assigned_employee_id)')
        .eq('id', conversationId)
        .single(),
    ])

  if (projErr || !project) throw new HttpError(404, 'Project not found')
  if (convErr || !conv) throw new HttpError(404, 'Conversation not found')

  if (!canAccessProjectDocuments(user, project)) {
    throw new HttpError(403, 'You are not authorized to manage email links for this project')
  }

  if (!conv.client_id || conv.client_id !== project.client_id) {
    throw new HttpError(403, 'Cannot link unmatched or cross-client conversations to projects')
  }

  return { project, conv }
}

function assertValidProjectStoragePath(projectId, storagePath) {
  const pathStr = String(storagePath || '')
  if (!pathStr || pathStr.includes('..')) {
    throw new HttpError(400, 'Invalid document storage path.')
  }
  const expectedPrefix = `${projectId}/`
  if (!pathStr.startsWith(expectedPrefix) || pathStr.slice(expectedPrefix.length).includes('/')) {
    throw new HttpError(403, 'Document storage path does not match the authorized project.')
  }
}

export function createProjectsRouter({ getDb, getStorage, requireAuth, requireAdmin }) {
  const router = express.Router()
  router.use(['/projects', '/project-updates'], requireAuth)
  const adminOnly = requireAdmin || ((req, res, next) => {
    if (req.user?.role !== 'admin') return next(new HttpError(403, 'Administrator access required.'))
    return next()
  })

  router.get('/projects', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { status, client_id, assigned_employee_id, priority, month, search } = req.query

    let query = db
      .from('projects')
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email, city, country, assigned_employee_id),
        assigned_employee:users!projects_assigned_employee_id_fkey(id, full_name, email, avatar_initials)
      `)
      .order('created_at', { ascending: false })

    if (status && status !== 'All' && status !== 'All projects') query = query.eq('status', status)
    if (client_id) query = query.eq('client_id', client_id)
    if (assigned_employee_id) query = query.eq('assigned_employee_id', assigned_employee_id)
    if (priority && priority !== 'All') query = query.eq('priority', priority)

    const { data, error } = await query
    if (error) throw mapSupabaseError(error, 'Failed to fetch projects')

    let list = (data || []).filter((p) => canAccessProjectDocuments(req.user, p))
    if (month) {
      const mPrefix = String(month)
      list = list.filter((p) => (p.assigned_date || '').startsWith(mPrefix))
    }
    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase()
      list = list.filter((p) =>
        [
          p.project_code,
          p.name,
          p.category,
          p.status,
          p.client?.company_name,
          p.client?.name,
          p.client?.email,
          p.assigned_employee?.full_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    }

    res.json({ projects: list })
  }))

  router.get('/project-updates', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const limit = Math.min(Number(req.query.limit || 50), 200)
    const { data, error } = await db
      .from('project_updates')
      .select(`
        *,
        employee:users!project_updates_employee_id_fkey(id, full_name, avatar_initials),
        project:projects(id, project_code, name, assigned_employee_id, created_by, client:clients(id, company_name, assigned_employee_id))
      `)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) throw mapSupabaseError(error, 'Failed to fetch project updates')
    const authorized = (data || []).filter((u) => u.project && canAccessProjectDocuments(req.user, u.project))
    res.json({ updates: authorized })
  }))

  router.post('/projects', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(projectCreateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: targetClient, error: clientErr } = await db
      .from('clients')
      .select('id, assigned_employee_id')
      .eq('id', parsed.data.client_id)
      .single()
    if (clientErr) throw mapSupabaseError(clientErr, 'Target client not found')
    if (!canUserAccessClient(req.user, targetClient)) {
      throw new HttpError(403, 'You are not authorized to create a project for this client.')
    }
    if (
      req.user.role !== 'admin' &&
      parsed.data.assigned_employee_id &&
      parsed.data.assigned_employee_id !== req.user.id
    ) {
      throw new HttpError(403, 'Employees can only create projects assigned to themselves.')
    }

    const assignedEmployeeId =
      req.user.role === 'admin' ? (parsed.data.assigned_employee_id || req.user.id) : req.user.id
    await assertValidInternalAssignee(db, assignedEmployeeId)

    const payload = {
      ...parsed.data,
      assigned_date: parsed.data.assigned_date || new Date().toISOString().slice(0, 10),
      assigned_employee_id: assignedEmployeeId,
      created_by: req.user.id,
    }
    if (payload.status === 'Delivered' && !payload.delivery_date) {
      payload.delivery_date = new Date().toISOString().slice(0, 10)
      payload.progress = 100
    } else if (payload.status === 'Completed' && payload.progress < 100) {
      payload.progress = 100
    }

    const { data, error } = await db
      .from('projects')
      .insert(payload)
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email, city, country),
        assigned_employee:users!projects_assigned_employee_id_fkey(id, full_name, email, avatar_initials)
      `)
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to create project')

    await db.from('project_updates').insert({
      project_id: data.id,
      employee_id: req.user.id,
      status_before: null,
      status_after: data.status,
      progress_percent: data.progress,
      update_text: `Project created (${data.status})`,
      is_demo: Boolean(data.is_demo),
    })

    await logActivity(db, {
      actor: req.user,
      action: 'project.created',
      entityType: 'project',
      entityId: data.id,
      summary: `Created project ${data.project_code} — ${data.name}`,
      metadata: { client_id: data.client_id },
    })

    res.status(201).json({ project: data })
  }))

  router.get('/projects/:id', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { id } = req.params

    const { data: project, error } = await db
      .from('projects')
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email, city, country, assigned_employee_id),
        assigned_employee:users!projects_assigned_employee_id_fkey(id, full_name, email, avatar_initials)
      `)
      .eq('id', id)
      .single()
    if (error) throw mapSupabaseError(error, 'Project not found')

    if (!canAccessProjectDocuments(req.user, project)) {
      throw new HttpError(403, 'You are not authorized to access this project.')
    }
    const canViewDocs = true

    const [{ data: updates }, docsResult, emailLinksResult, { data: communications }, linkCtx] = await Promise.all([
      db
        .from('project_updates')
        .select('*, employee:users!project_updates_employee_id_fkey(id, full_name, avatar_initials)')
        .eq('project_id', id)
        .order('created_at', { ascending: false }),
      canViewDocs
        ? db
            .from('project_documents')
            .select('*, uploader:users!project_documents_uploaded_by_fkey(id, full_name, avatar_initials)')
            .eq('project_id', id)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      canViewDocs
        ? db
            .from('project_email_links')
            .select('*, conversation:conversations(*, client:clients(id, assigned_employee_id))')
            .eq('project_id', id)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      db
        .from('communication_logs')
        .select('*, employee:users!communication_logs_employee_id_fkey(id, full_name, avatar_initials)')
        .eq('project_id', id)
        .order('occurred_at', { ascending: false }),
      canViewDocs ? loadAccessibleProjectLinkContext(db, req.user) : Promise.resolve({ accessibleConversationIds: new Set() }),
    ])

    let authorizedEmailLinks = []
    if (canViewDocs && (emailLinksResult?.data || []).length > 0) {
      const convIds = emailLinksResult.data.map((lk) => lk.conversation_id).filter(Boolean)
      const { data: convEmails } = convIds.length
        ? await db
            .from('emails')
            .select('id, client_id, conversation_id, client:clients(id, assigned_employee_id)')
            .in('conversation_id', convIds)
        : { data: [] }

      const emailsByConv = new Map()
      for (const em of convEmails || []) {
        const arr = emailsByConv.get(em.conversation_id) || []
        arr.push(em)
        emailsByConv.set(em.conversation_id, arr)
      }

      authorizedEmailLinks = emailLinksResult.data.filter((lk) => {
        const conv = lk.conversation
        if (!conv || !conv.client_id || conv.client_id !== project.client_id) return false
        return canUserAccessConversation(
          req.user,
          conv,
          emailsByConv.get(conv.id) || [],
          linkCtx.accessibleConversationIds
        )
      })
    }

    res.json({
      project,
      updates: updates || [],
      documents: docsResult?.data || [],
      documents_restricted: !canViewDocs,
      email_links: authorizedEmailLinks,
      communications: communications || [],
    })
  }))

  router.put('/projects/:id', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(projectUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: existing, error: fetchErr } = await db
      .from('projects')
      .select('*, client:clients(id, assigned_employee_id)')
      .eq('id', req.params.id)
      .single()
    if (fetchErr) throw mapSupabaseError(fetchErr, 'Project not found')
    if (!canAccessProjectDocuments(req.user, existing)) {
      throw new HttpError(403, 'You are not authorized to modify this project.')
    }
    if (req.user.role !== 'admin') {
      if ('client_id' in parsed.data && parsed.data.client_id && parsed.data.client_id !== existing.client_id) {
        throw new HttpError(403, 'Employees cannot move projects to another client.')
      }
      if (
        'assigned_employee_id' in parsed.data &&
        parsed.data.assigned_employee_id &&
        parsed.data.assigned_employee_id !== existing.assigned_employee_id
      ) {
        throw new HttpError(403, 'Employees cannot reassign projects to another team member.')
      }
    }

    if ('assigned_employee_id' in parsed.data && parsed.data.assigned_employee_id) {
      await assertValidInternalAssignee(db, parsed.data.assigned_employee_id)
    }

    const updatesPayload = { ...parsed.data }
    if (req.user.role !== 'admin') {
      delete updatesPayload.client_id
      delete updatesPayload.assigned_employee_id
      delete updatesPayload.is_demo
    }
    if (updatesPayload.status === 'Delivered') {
      if (!updatesPayload.delivery_date && !existing.delivery_date) {
        updatesPayload.delivery_date = new Date().toISOString().slice(0, 10)
      }
      if (updatesPayload.progress === undefined) updatesPayload.progress = 100
    } else if (updatesPayload.status === 'Completed' && updatesPayload.progress === undefined) {
      updatesPayload.progress = 100
    }

    const { data, error } = await db
      .from('projects')
      .update(updatesPayload)
      .eq('id', req.params.id)
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email, city, country),
        assigned_employee:users!projects_assigned_employee_id_fkey(id, full_name, email, avatar_initials)
      `)
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to update project')

    const statusChanged = existing.status !== data.status
    const progressChanged = existing.progress !== data.progress
    if (statusChanged || progressChanged || updatesPayload.final_delivery_link) {
      const parts = []
      if (statusChanged) parts.push(`Status changed from ${existing.status} to ${data.status}`)
      if (progressChanged) parts.push(`Progress updated to ${data.progress}%`)
      if (updatesPayload.final_delivery_link && updatesPayload.final_delivery_link !== existing.final_delivery_link) {
        parts.push('Delivery link recorded')
      }
      await db.from('project_updates').insert({
        project_id: data.id,
        employee_id: req.user.id,
        status_before: existing.status,
        status_after: data.status,
        progress_percent: data.progress,
        update_text: parts.join(' · '),
        is_demo: Boolean(data.is_demo),
      })
    }

    await logActivity(db, {
      actor: req.user,
      action: 'project.updated',
      entityType: 'project',
      entityId: data.id,
      summary: `Updated project ${data.project_code} (${data.status}, ${data.progress}%)`,
      metadata: updatesPayload,
    })

    res.json({ project: data })
  }))

  router.post('/projects/:id/updates', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(projectProgressUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: existing, error: fetchErr } = await db
      .from('projects')
      .select('*, client:clients(id, assigned_employee_id)')
      .eq('id', req.params.id)
      .single()
    if (fetchErr) throw mapSupabaseError(fetchErr, 'Project not found')
    if (!canAccessProjectDocuments(req.user, existing)) {
      throw new HttpError(403, 'You are not authorized to add updates to this project.')
    }

    const nextStatus = parsed.data.status_after || existing.status
    const nextProgress =
      parsed.data.progress_percent !== undefined
        ? parsed.data.progress_percent
        : nextStatus === 'Completed' || nextStatus === 'Delivered'
          ? 100
          : existing.progress

    const projectPatch = {
      status: nextStatus,
      progress: nextProgress,
    }
    if (parsed.data.delivery_date) projectPatch.delivery_date = parsed.data.delivery_date
    if (nextStatus === 'Delivered' && !projectPatch.delivery_date && !existing.delivery_date) {
      projectPatch.delivery_date = new Date().toISOString().slice(0, 10)
    }
    if (parsed.data.final_delivery_link !== undefined) {
      projectPatch.final_delivery_link = parsed.data.final_delivery_link
    }

    const { data: updatedProject, error: updErr } = await db
      .from('projects')
      .update(projectPatch)
      .eq('id', existing.id)
      .select(`
        *,
        client:clients(id, client_code, name, company_name, email, city, country),
        assigned_employee:users!projects_assigned_employee_id_fkey(id, full_name, email, avatar_initials)
      `)
      .single()
    if (updErr) throw mapSupabaseError(updErr, 'Failed to update project progress')

    const { data: updateRow, error: insertErr } = await db
      .from('project_updates')
      .insert({
        project_id: existing.id,
        employee_id: req.user.id,
        status_before: existing.status,
        status_after: nextStatus,
        progress_percent: nextProgress,
        update_text: parsed.data.update_text,
        is_demo: Boolean(existing.is_demo),
      })
      .select('*, employee:users!project_updates_employee_id_fkey(id, full_name, avatar_initials)')
      .single()
    if (insertErr) throw mapSupabaseError(insertErr, 'Failed to save progress update')

    await logActivity(db, {
      actor: req.user,
      action: 'project.progress_added',
      entityType: 'project',
      entityId: existing.id,
      summary: `Posted update on ${existing.project_code}: ${parsed.data.update_text}`,
    })

    res.status(201).json({ project: updatedProject, update: updateRow })
  }))

  router.get('/projects/:id/documents', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data: project, error: projErr } = await db
      .from('projects')
      .select('id, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)')
      .eq('id', req.params.id)
      .single()
    if (projErr) throw mapSupabaseError(projErr, 'Project not found')

    if (!canAccessProjectDocuments(req.user, project)) {
      throw new HttpError(403, 'You do not have permission to access documents for this project.')
    }

    const { data, error } = await db
      .from('project_documents')
      .select('*, uploader:users!project_documents_uploaded_by_fkey(id, full_name, avatar_initials)')
      .eq('project_id', project.id)
      .order('created_at', { ascending: false })
    if (error) throw mapSupabaseError(error, 'Failed to fetch project documents')

    res.json({ documents: data || [] })
  }))

  router.post('/projects/:id/documents', requireAuth, upload.single('file'), asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'No file provided in "file" field')

    const db = getDb(req.accessToken)
    const { data: project, error: projErr } = await db
      .from('projects')
      .select('id, project_code, name, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)')
      .eq('id', req.params.id)
      .single()
    if (projErr) throw mapSupabaseError(projErr, 'Project not found')

    if (!canAccessProjectDocuments(req.user, project)) {
      throw new HttpError(403, 'You do not have permission to upload documents to this project.')
    }

    const cleanName = sanitizeFileName(req.file.originalname)
    const storagePath = `${project.id}/${Date.now()}-${cleanName}`
    assertValidProjectStoragePath(project.id, storagePath)
    const bucket = env.storageBucket || 'project-documents'

    const storage = getStorage ? getStorage() : db.storage
    const { error: uploadErr } = await storage.from(bucket).upload(storagePath, req.file.buffer, {
      contentType: req.file.mimetype,
      upsert: false,
    })
    if (uploadErr) throw new HttpError(500, `Storage upload failed: ${uploadErr.message}`)

    // Always bind uploaded_by to the authenticated req.user.id
    const { data: docRow, error: docErr } = await db
      .from('project_documents')
      .insert({
        project_id: project.id,
        uploaded_by: req.user.id,
        file_name: req.file.originalname,
        mime_type: req.file.mimetype,
        size_bytes: req.file.size,
        storage_bucket: bucket,
        storage_path: storagePath,
        notes: req.body?.notes || null,
      })
      .select('*, uploader:users!project_documents_uploaded_by_fkey(id, full_name, avatar_initials)')
      .single()

    if (docErr) throw mapSupabaseError(docErr, 'Failed to save document metadata')

    await logActivity(db, {
      actor: req.user,
      action: 'project.document_uploaded',
      entityType: 'project',
      entityId: project.id,
      summary: `Uploaded ${req.file.originalname} to ${project.project_code}`,
    })

    res.status(201).json({ document: docRow })
  }))

  router.get('/projects/:id/documents/:docId/download', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data: project, error: projErr } = await db
      .from('projects')
      .select('id, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)')
      .eq('id', req.params.id)
      .single()
    if (projErr) throw mapSupabaseError(projErr, 'Project not found')

    if (!canAccessProjectDocuments(req.user, project)) {
      throw new HttpError(403, 'You do not have permission to download documents for this project.')
    }

    const { data: doc, error } = await db
      .from('project_documents')
      .select('*')
      .eq('id', req.params.docId)
      .eq('project_id', project.id)
      .single()
    if (error) throw mapSupabaseError(error, 'Document not found')

    const expectedBucket = env.storageBucket || 'project-documents'
    if (doc.storage_bucket !== expectedBucket) {
      throw new HttpError(403, 'Document storage bucket is invalid.')
    }
    assertValidProjectStoragePath(project.id, doc.storage_path)

    const storage = getStorage ? getStorage() : db.storage
    const { data: signed, error: signErr } = await storage
      .from(doc.storage_bucket)
      .createSignedUrl(doc.storage_path, 60)
    if (signErr) throw new HttpError(500, `Failed to generate download link: ${signErr.message}`)

    res.json({ signed_url: signed.signedUrl, file_name: doc.file_name })
  }))

  router.delete('/projects/:id/documents/:docId', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data: doc, error } = await db
      .from('project_documents')
      .select('*')
      .eq('id', req.params.docId)
      .eq('project_id', req.params.id)
      .single()
    if (error) throw mapSupabaseError(error, 'Document not found')

    assertValidProjectStoragePath(req.params.id, doc.storage_path)

    const storage = getStorage ? getStorage() : db.storage
    await storage.from(doc.storage_bucket).remove([doc.storage_path])
    await db.from('project_documents').delete().eq('id', doc.id)

    await logActivity(db, {
      actor: req.user,
      action: 'project.document_deleted',
      entityType: 'project',
      entityId: req.params.id,
      summary: `Deleted document ${doc.file_name}`,
    })

    res.json({ deleted: true, id: doc.id })
  }))

  router.post('/projects/:id/email-links', requireAuth, asyncHandler(async (req, res) => {
    const conversationId = req.body?.conversation_id
    if (!conversationId) throw new HttpError(400, 'conversation_id is required')

    const db = getDb(req.accessToken)
    await assertProjectEmailLinkAccess(db, req.user, req.params.id, conversationId)

    const { data, error } = await db
      .from('project_email_links')
      .insert({
        project_id: req.params.id,
        conversation_id: conversationId,
        linked_by: req.user.id,
        notes: req.body?.notes || null,
      })
      .select('*, conversation:conversations(*)')
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to link conversation to project')

    await logActivity(db, {
      actor: req.user,
      action: 'project.email_linked',
      entityType: 'project',
      entityId: req.params.id,
      summary: `Linked conversation ${conversationId} to project`,
    })

    res.status(201).json({ link: data })
  }))

  router.delete('/projects/:id/email-links/:conversationId', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    await assertProjectEmailLinkAccess(db, req.user, req.params.id, req.params.conversationId)

    const { error } = await db
      .from('project_email_links')
      .delete()
      .eq('project_id', req.params.id)
      .eq('conversation_id', req.params.conversationId)
    if (error) throw mapSupabaseError(error, 'Failed to unlink conversation')
    res.json({ deleted: true })
  }))

  router.delete('/projects/:id', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data: existing } = await db.from('projects').select('id, project_code, name').eq('id', req.params.id).maybeSingle()
    if (!existing) throw new HttpError(404, 'Project not found')

    const { error } = await db.from('projects').delete().eq('id', req.params.id)
    if (error) throw mapSupabaseError(error, 'Failed to delete project')

    await logActivity(db, {
      actor: req.user,
      action: 'project.deleted',
      entityType: 'project',
      entityId: existing.id,
      summary: `Deleted project ${existing.project_code} — ${existing.name}`,
    })

    res.json({ deleted: true, id: req.params.id })
  }))

  return router
}
