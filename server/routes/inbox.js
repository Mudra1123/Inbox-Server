import express from 'express'
import { env } from '../config/env.js'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { canUserAccessClient } from './clients.js'
import { canAccessProjectDocuments } from './projects.js'

/**
 * Compute conversation IDs linked to projects the user is authorized to access.
 */
export async function loadAccessibleProjectLinkContext(db, user) {
  if (!user || !user.is_active) {
    return { accessibleConversationIds: new Map(), linksByConv: new Map() }
  }

  const { data: links } = await db
    .from('project_email_links')
    .select('id, conversation_id, project:projects(id, client_id, project_code, name, status, assigned_employee_id, created_by, client:clients(id, assigned_employee_id))')

  // Map conversation_id -> Set<project.client_id> so cross-client links created by admins
  // never expose unrelated clients' emails/conversations to employees of another client.
  const accessibleConversationIds = new Map()
  const linksByConv = new Map()

  for (const lk of links || []) {
    if (lk.project) {
      const arr = linksByConv.get(lk.conversation_id) || []
      arr.push({
        id: lk.project.id,
        project_code: lk.project.project_code,
        name: lk.project.name,
        status: lk.project.status,
      })
      linksByConv.set(lk.conversation_id, arr)

      if (canAccessProjectDocuments(user, lk.project) && lk.project.client_id) {
        let clientIds = accessibleConversationIds.get(lk.conversation_id)
        if (!clientIds) {
          clientIds = new Set()
          accessibleConversationIds.set(lk.conversation_id, clientIds)
        }
        clientIds.add(lk.project.client_id)
      }
    }
  }

  return { accessibleConversationIds, linksByConv }
}

function hasAccessibleProjectLink(accessibleContext, conversationId, entityClientId) {
  if (!accessibleContext || !conversationId) return false
  if (accessibleContext instanceof Map) {
    const allowedClientIds = accessibleContext.get(conversationId)
    return Boolean(allowedClientIds && entityClientId && allowedClientIds.has(entityClientId))
  }
  if (accessibleContext instanceof Set) {
    return accessibleContext.has(conversationId)
  }
  return false
}

/**
 * Mirrors PostgreSQL RLS rules in migration 005:
 * - Admin: all emails (including unmatched).
 * - Employee: only matched emails (client_id != null) whose client is assigned
 *   to the employee OR whose conversation is linked to an authorized same-client project.
 * - Client / inactive / other roles: denied.
 */
export function canUserAccessEmail(user, email, accessibleContext = null) {
  if (!user || !user.is_active || !email) return false
  if (user.role === 'admin') return true
  if (user.role !== 'employee') return false
  if (!email.client_id) return false
  return (
    canUserAccessClient(user, email.client) ||
    hasAccessibleProjectLink(accessibleContext, email.conversation_id, email.client_id)
  )
}

export function canUserAccessConversation(user, conv, convEmails = [], accessibleContext = null) {
  if (!user || !user.is_active || !conv) return false
  if (user.role === 'admin') return true
  if (user.role !== 'employee') return false
  if (conv.client && canUserAccessClient(user, conv.client)) return true
  if ((convEmails || []).some((em) => canUserAccessEmail(user, em, accessibleContext))) return true
  if (conv.client_id && hasAccessibleProjectLink(accessibleContext, conv.id, conv.client_id)) return true
  return false
}

/**
 * Phase 3 email & conversation management endpoints (read-only Gmail data).
 * Never fabricates fake Gmail messages and exposes NO send/reply/forward/delete actions.
 */
export function createInboxRouter({ getDb, getStorage, requireAuth, requireAdmin }) {
  const router = express.Router()
  router.use(['/conversations', '/emails', '/email-sync-history'], requireAuth)
  const adminOnly = requireAdmin || ((req, res, next) => {
    if (req.user?.role !== 'admin') return next(new HttpError(403, 'Administrator access required.'))
    return next()
  })

  router.get('/conversations', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { client_id, matched, search, page = '1', limit = '20' } = req.query

    let query = db
      .from('conversations')
      .select('*, client:clients(id, client_code, name, company_name, email, assigned_employee_id, is_demo)')
      .order('last_message_at', { ascending: false, nullsFirst: false })

    if (client_id) query = query.eq('client_id', client_id)

    const [{ data, error }, { data: allEmails }, { accessibleConversationIds, linksByConv }] = await Promise.all([
      query,
      db.from('emails').select('id, conversation_id, client_id, client:clients(id, assigned_employee_id)'),
      loadAccessibleProjectLinkContext(db, req.user),
    ])
    if (error) throw mapSupabaseError(error, 'Failed to fetch conversations')

    const emailsByConv = new Map()
    for (const em of allEmails || []) {
      const arr = emailsByConv.get(em.conversation_id) || []
      arr.push(em)
      emailsByConv.set(em.conversation_id, arr)
    }

    let list = (data || [])
      .filter((cv) => canUserAccessConversation(req.user, cv, emailsByConv.get(cv.id) || [], accessibleConversationIds))
      .map((cv) => ({
        ...cv,
        linked_projects: linksByConv.get(cv.id) || [],
      }))

    if (matched === 'true') list = list.filter((cv) => Boolean(cv.client_id))
    else if (matched === 'false') list = list.filter((cv) => !cv.client_id)

    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase()
      list = list.filter((cv) =>
        [cv.subject, cv.snippet, cv.gmail_thread_id, cv.client?.company_name, cv.client?.email]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    }

    const pageNum = Math.max(1, Number(page) || 1)
    const pageSize = Math.min(100, Math.max(1, Number(limit) || 20))
    const total = list.length
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const offset = (pageNum - 1) * pageSize
    const paged = list.slice(offset, offset + pageSize)

    res.json({
      conversations: paged,
      total,
      page: pageNum,
      limit: pageSize,
      total_pages: totalPages,
    })
  }))

  router.get('/conversations/:id', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const [{ data: conversation, error }, { data: messages }, { accessibleConversationIds, linksByConv }] = await Promise.all([
      db
        .from('conversations')
        .select('*, client:clients(id, client_code, name, company_name, email, assigned_employee_id, is_demo)')
        .eq('id', req.params.id)
        .single(),
      db
        .from('emails')
        .select('*, client:clients(id, client_code, name, company_name, email, assigned_employee_id, is_demo), attachments:email_attachments(*)')
        .eq('conversation_id', req.params.id)
        .order('sent_at', { ascending: true }),
      loadAccessibleProjectLinkContext(db, req.user),
    ])

    if (error) throw mapSupabaseError(error, 'Conversation not found')

    if (!canUserAccessConversation(req.user, conversation, messages || [], accessibleConversationIds)) {
      throw new HttpError(403, 'You do not have permission to access this conversation.')
    }

    const authorizedMessages = (messages || []).filter((em) =>
      canUserAccessEmail(req.user, em, accessibleConversationIds)
    )

    res.json({
      conversation,
      emails: authorizedMessages,
      linked_projects: linksByConv.get(conversation.id) || [],
    })
  }))

  router.post('/conversations/:id/link-project', requireAuth, asyncHandler(async (req, res) => {
    const projectId = req.body?.project_id
    if (!projectId) throw new HttpError(400, 'project_id is required')

    const db = getDb(req.accessToken)
    const [{ data: conv, error: cErr }, { data: convEmails }, { data: project, error: pErr }, { accessibleConversationIds }] = await Promise.all([
      db
        .from('conversations')
        .select('id, subject, client_id, client:clients(id, assigned_employee_id)')
        .eq('id', req.params.id)
        .single(),
      db
        .from('emails')
        .select('id, conversation_id, client_id, client:clients(id, assigned_employee_id)')
        .eq('conversation_id', req.params.id),
      db
        .from('projects')
        .select('id, client_id, project_code, name, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)')
        .eq('id', projectId)
        .single(),
      loadAccessibleProjectLinkContext(db, req.user),
    ])
    if (cErr) throw mapSupabaseError(cErr, 'Conversation not found')
    if (pErr) throw mapSupabaseError(pErr, 'Project not found')

    if (!canUserAccessConversation(req.user, conv, convEmails || [], accessibleConversationIds)) {
      throw new HttpError(403, 'You do not have permission to access this conversation.')
    }
    if (!canAccessProjectDocuments(req.user, project)) {
      throw new HttpError(403, 'You do not have permission to link emails to this project.')
    }
    const projectClientId = project.client_id || project.client?.id || null
    if (!conv.client_id || !projectClientId || conv.client_id !== projectClientId) {
      throw new HttpError(403, 'Cannot link a conversation to a project belonging to a different client.')
    }

    const { data: link, error } = await db
      .from('project_email_links')
      .insert({
        project_id: project.id,
        conversation_id: conv.id,
        linked_by: req.user.id,
        notes: req.body?.notes || null,
      })
      .select('*')
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to link conversation to project')

    await logActivity(db, {
      actor: req.user,
      action: 'conversation.linked_project',
      entityType: 'conversation',
      entityId: conv.id,
      summary: `Linked thread "${conv.subject}" to project ${project.project_code}`,
    })

    res.status(201).json({ link })
  }))

  router.get('/emails', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { folder, search, client_id, matched, date_from, date_to, page = '1', limit = '20' } = req.query

    let query = db
      .from('emails')
      .select('*, client:clients(id, client_code, name, company_name, email, assigned_employee_id, is_demo), attachments:email_attachments(*)')
      .order('sent_at', { ascending: false })

    if (client_id) query = query.eq('client_id', client_id)

    const [{ data, error }, { accessibleConversationIds }] = await Promise.all([
      query,
      loadAccessibleProjectLinkContext(db, req.user),
    ])
    if (error) throw mapSupabaseError(error, 'Failed to fetch emails')

    const authorizedRows = (data || []).filter((em) =>
      canUserAccessEmail(req.user, em, accessibleConversationIds)
    )
    const unmatchedCount = authorizedRows.filter((em) => !em.client_id).length

    let list = authorizedRows
    if (folder && folder !== 'All') {
      if (folder === 'Starred') list = list.filter((em) => em.is_starred)
      else if (folder === 'Important') list = list.filter((em) => em.is_starred || em.is_unread)
      else if (folder === 'Unmatched') list = list.filter((em) => !em.client_id)
      else list = list.filter((em) => em.folder === folder)
    }

    if (matched === 'true') list = list.filter((em) => Boolean(em.client_id))
    else if (matched === 'false') list = list.filter((em) => !em.client_id)

    if (date_from) {
      list = list.filter((em) => String(em.sent_at || '').slice(0, 10) >= String(date_from))
    }
    if (date_to) {
      list = list.filter((em) => String(em.sent_at || '').slice(0, 10) <= String(date_to))
    }

    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase()
      list = list.filter((em) =>
        [
          em.subject,
          em.from_name,
          em.from_email,
          ...(em.to_emails || []),
          ...(em.cc_emails || []),
          ...(em.bcc_emails || []),
          em.snippet,
          em.body_text,
          em.client?.company_name,
          em.client?.name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle)
      )
    }

    const pageNum = Math.max(1, Number(page) || 1)
    const pageSize = Math.min(100, Math.max(1, Number(limit) || 20))
    const total = list.length
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const offset = (pageNum - 1) * pageSize
    const paged = list.slice(offset, offset + pageSize)

    res.json({
      emails: paged,
      total,
      page: pageNum,
      limit: pageSize,
      total_pages: totalPages,
      unmatched_count: unmatchedCount,
    })
  }))

  router.get('/emails/:id', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const [{ data: email, error }, { accessibleConversationIds, linksByConv }] = await Promise.all([
      db
        .from('emails')
        .select('*, client:clients(id, client_code, name, company_name, email, assigned_employee_id, is_demo), attachments:email_attachments(*)')
        .eq('id', req.params.id)
        .single(),
      loadAccessibleProjectLinkContext(db, req.user),
    ])
    if (error) throw mapSupabaseError(error, 'Email not found')

    if (!canUserAccessEmail(req.user, email, accessibleConversationIds)) {
      throw new HttpError(403, 'You do not have permission to access this email.')
    }

    const { data: conversation } = await db
      .from('conversations')
      .select('*')
      .eq('id', email.conversation_id)
      .maybeSingle()

    res.json({
      email,
      conversation: conversation || null,
      linked_projects: linksByConv.get(email.conversation_id) || [],
    })
  }))

  router.get('/emails/:id/attachments/:attachmentId/download', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const [{ data: email, error: eErr }, { accessibleConversationIds }] = await Promise.all([
      db
        .from('emails')
        .select('id, conversation_id, client_id, client:clients(id, assigned_employee_id)')
        .eq('id', req.params.id)
        .single(),
      loadAccessibleProjectLinkContext(db, req.user),
    ])
    if (eErr) throw mapSupabaseError(eErr, 'Email not found')

    if (!canUserAccessEmail(req.user, email, accessibleConversationIds)) {
      throw new HttpError(403, 'You do not have permission to access attachments for this email.')
    }

    const { data: att, error: aErr } = await db
      .from('email_attachments')
      .select('*')
      .eq('id', req.params.attachmentId)
      .eq('email_id', email.id)
      .single()
    if (aErr) throw mapSupabaseError(aErr, 'Attachment not found')

    const expectedBucket = env.gmailArchiveBucket || 'email-archives'
    if (att.storage_bucket !== expectedBucket) {
      throw new HttpError(403, 'Attachment storage bucket is invalid.')
    }
    const pathStr = String(att.storage_path || '')
    if (!pathStr || pathStr.includes('..') || !pathStr.startsWith(`${email.id}/`) || pathStr.slice(email.id.length + 1).includes('/')) {
      throw new HttpError(403, 'Attachment storage path is invalid.')
    }

    const storage = getStorage ? getStorage() : db.storage
    const { data: signed, error: signErr } = await storage
      .from(att.storage_bucket)
      .createSignedUrl(att.storage_path, 60)
    if (signErr) throw new HttpError(500, `Failed to generate download link: ${signErr.message}`)

    res.json({ signed_url: signed.signedUrl, file_name: att.file_name })
  }))

  router.post('/emails/:id/match-client', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const clientId = req.body?.client_id
    if (!clientId) throw new HttpError(400, 'client_id is required')

    const db = getDb(req.accessToken)
    const { data: client, error: cErr } = await db
      .from('clients')
      .select('id, client_code, name, company_name, email')
      .eq('id', clientId)
      .single()
    if (cErr) throw mapSupabaseError(cErr, 'Client not found')

    const { data: updatedEmail, error: eErr } = await db
      .from('emails')
      .update({ client_id: client.id, is_matched: true })
      .eq('id', req.params.id)
      .select('*, client:clients(id, client_code, name, company_name, email)')
      .single()
    if (eErr) throw mapSupabaseError(eErr, 'Email not found')

    if (updatedEmail.conversation_id) {
      await db
        .from('conversations')
        .update({ client_id: client.id })
        .eq('id', updatedEmail.conversation_id)
    }

    await logActivity(db, {
      actor: req.user,
      action: 'email.matched_client',
      entityType: 'email',
      entityId: updatedEmail.id,
      summary: `Matched email "${updatedEmail.subject}" to client ${client.company_name} (${client.client_code})`,
    })

    res.json({ email: updatedEmail })
  }))

  router.get('/email-sync-history', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const [{ data: history, error }, { data: conn }] = await Promise.all([
      db.from('email_sync_history').select('*').order('started_at', { ascending: false }).limit(20),
      db
        .from('gmail_connections')
        .select('status, gmail_account_email, last_synced_at')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])
    if (error) throw mapSupabaseError(error, 'Failed to fetch email sync history')

    const status = conn?.status || 'Not Connected'
    res.json({
      sync_history: history || [],
      gmail_connected: status === 'Connected' || status === 'Syncing',
      status,
      gmail_account_email: conn?.gmail_account_email || null,
      phase: 3,
    })
  }))

  return router
}
