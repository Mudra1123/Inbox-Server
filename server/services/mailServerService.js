import crypto from 'node:crypto'
import { HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'

export const COMPANY_MAIL_DOMAIN = 'tejaskpai.com'
export const COMPANY_BRAND_NAME = 'TEJASKP AI SOFTWARE'
export const DIGITAL_SIGNATURE_HEADER = 'Digital Signature'
export const DEFAULT_MAILBOX_QUOTA_BYTES = 5 * 1024 * 1024 * 1024 // 5 GB
export const MAX_MAIL_ATTACHMENT_BYTES = 25 * 1024 * 1024 // 25 MB (signed direct upload)
export const MAX_PROXIED_ATTACHMENT_BYTES = 4 * 1024 * 1024 // 4 MB (Vercel Express body limit compatible)
export const MAX_INTERNAL_RECIPIENTS = 50 // Max unique internal recipients per message (Vercel timeout safe)
export const MAX_CLEANUP_ATTEMPTS = 5
export const MAILBOX_ATTACHMENTS_BUCKET = 'mailbox-attachments'
export const MAIL_FOLDERS = ['Inbox', 'Sent', 'Drafts', 'Trash']

const LOCAL_PART_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/
const EMAIL_BASIC_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STORAGE_PATH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/]+$/i

const ALLOWED_HTML_TAGS = new Set([
  'p',
  'br',
  'div',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'blockquote',
  'pre',
  'code',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
])

const VOID_HTML_TAGS = new Set(['br', 'hr'])
const DANGEROUS_HTML_BLOCKS_RE =
  /<(script|style|iframe|object|embed|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi
const DANGEROUS_SELF_CLOSING_RE =
  /<(script|style|iframe|object|embed|svg|math|noscript|template|meta|link|base|form|input|button|textarea|select)\b[^>]*\/?>/gi

/** Ensure caller is an active authenticated company user. */
export function assertActiveCompanyUser(user) {
  if (!user || !user.is_active || !['admin', 'employee'].includes(user.role)) {
    throw new HttpError(403, 'Active company user account required.')
  }
}

/** Ensure caller has administrative privileges. */
export function assertAdminUser(user) {
  assertActiveCompanyUser(user)
  if (user.role !== 'admin') {
    throw new HttpError(403, 'Administrator access required for mail server management.')
  }
}

/** Strict allowlist HTML sanitizer for stored email bodies (Phase C must still use DOMPurify/sandbox). */
export function sanitizeEmailHtml(rawHtml) {
  if (rawHtml === null || rawHtml === undefined) return null
  let input = String(rawHtml)
  if (!input.trim()) return null

  input = input
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(DANGEROUS_HTML_BLOCKS_RE, '')
    .replace(DANGEROUS_SELF_CLOSING_RE, '')

  const sanitized = input.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (fullMatch, rawTag, rawAttrs) => {
    const tag = String(rawTag || '').toLowerCase()
    if (!ALLOWED_HTML_TAGS.has(tag)) return ''

    const isClosing = fullMatch.startsWith('</')
    if (isClosing) {
      return VOID_HTML_TAGS.has(tag) ? '' : `</${tag}>`
    }

    if (tag === 'a') {
      const hrefMatch = String(rawAttrs || '').match(
        /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
      )
      const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim()
      const decodedControlStripped = rawHref.replace(/[\u0000-\u0020]+/g, '')
      const safeScheme =
        /^(https?:|mailto:)/i.test(decodedControlStripped) ||
        decodedControlStripped.startsWith('#') ||
        (decodedControlStripped.startsWith('/') && !decodedControlStripped.startsWith('//'))

      if (!rawHref || !safeScheme) {
        return '<a rel="noopener noreferrer">'
      }
      const escapedHref = rawHref.replace(/"/g, '&quot;')
      return `<a href="${escapedHref}" rel="noopener noreferrer">`
    }

    return VOID_HTML_TAGS.has(tag) ? `<${tag}>` : `<${tag}>`
  })

  return sanitized.trim() ? sanitized : null
}

/** Sanitize user-supplied attachment filename for safe Storage object paths. */
export function sanitizeAttachmentFileName(rawName) {
  const base = String(rawName || 'attachment')
    .replace(/[/\\]+/g, '-')
    .replace(/\.\.+/g, '.')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
  return base || 'attachment'
}

/** Validate storage object path matches "<message_uuid>/<safe_filename>". */
export function assertValidMailboxStoragePath(messageId, storagePath) {
  const pathStr = String(storagePath || '')
  if (!pathStr || pathStr.includes('..') || !STORAGE_PATH_RE.test(pathStr)) {
    throw new HttpError(400, 'Invalid attachment storage path.')
  }
  const prefix = `${String(messageId || '').toLowerCase()}/`
  if (!pathStr.toLowerCase().startsWith(prefix) || pathStr.slice(prefix.length).includes('/')) {
    throw new HttpError(403, 'Attachment storage path does not match target message.')
  }
}

/** Compute canonical UTF-8 message byte size on the server; never trust client size. */
export function computeRawMessageBytes(bodyText, bodyHtml) {
  const textBytes = Buffer.byteLength(String(bodyText || ''), 'utf8')
  const htmlBytes = bodyHtml ? Buffer.byteLength(String(bodyHtml), 'utf8') : 0
  return Math.max(0, textBytes + htmlBytes)
}

function buildMessageSnippet(bodyText, bodyHtml) {
  const source =
    String(bodyText || '').trim() ||
    String(bodyHtml || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  return source.slice(0, 160)
}

export function normalizeRecipientList(rawList) {
  if (!Array.isArray(rawList)) return []
  const seen = new Set()
  const result = []
  for (const entry of rawList) {
    const cleaned = String(entry || '').trim().toLowerCase()
    if (!cleaned) continue
    if (!EMAIL_BASIC_RE.test(cleaned)) {
      throw new HttpError(400, `Invalid email address format: ${cleaned}`)
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned)
      result.push(cleaned)
    }
  }
  return result
}

function assertValidUuid(id, label = 'ID') {
  if (!id || !UUID_RE.test(String(id))) {
    throw new HttpError(400, `Invalid ${label} format.`)
  }
}

function normalizeEmailArray(val) {
  return Array.isArray(val) ? val.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean) : []
}

function assertRpcAvailable(db, contextLabel) {
  if (!db || typeof db.rpc !== 'function') {
    throw new HttpError(503, `Database RPC interface unavailable for ${contextLabel}.`)
  }
}

function mapAtomicRpcError(error, fallbackMessage) {
  const code = String(error?.code || '')
  const msg = String(error?.message || fallbackMessage || 'Database operation failed')
  if (code === '23505') return new HttpError(409, msg, { code })
  if (code === '42501') {
    const isRecipientInactive = msg.toLowerCase().includes('cannot deliver to')
    return new HttpError(isRecipientInactive ? 400 : 403, msg, { code })
  }
  if (code === 'P0002') {
    const isMissingRecipient = msg.toLowerCase().includes('recipient')
    return new HttpError(isMissingRecipient ? 400 : 404, msg, { code })
  }
  if (code === 'P0001' || msg.toLowerCase().includes('quota exceeded')) {
    return new HttpError(507, msg, { code })
  }
  if (code === '23514' || code === '22023') return new HttpError(400, msg, { code })
  if (code.startsWith('XX')) return new HttpError(500, msg, { code })
  return mapSupabaseError(error, fallbackMessage)
}

export async function getMailServerSettings(db) {
  const { data, error } = await db
    .from('mail_server_settings')
    .select('*')
    .eq('setting_key', 'default')
    .maybeSingle()

  if (error) {
    throw mapSupabaseError(error, 'Failed to load mail server settings')
  }

  return (
    data || {
      setting_key: 'default',
      default_domain: COMPANY_MAIL_DOMAIN,
      default_quota_bytes: DEFAULT_MAILBOX_QUOTA_BYTES,
      transport_mode: 'internal_only',
      external_sending_enabled: false,
      external_receiving_enabled: false,
      allow_employee_external_send: false,
      inbound_routing_mode: 'disabled',
      tls_verified: false,
      connection_status: 'Internal Only',
    }
  )
}

export async function getMailboxStorageUsage(db, mailbox) {
  assertRpcAvailable(db, 'mailbox storage accounting')
  const { data, error } = await db.rpc('get_mailbox_storage_usage', {
    p_mailbox_id: mailbox.id,
  })
  if (error) throw mapAtomicRpcError(error, 'Failed to read mailbox storage usage')
  return data
}

export async function getMailServerStorageSummary(db) {
  assertRpcAvailable(db, 'mail server storage summary')
  const { data, error } = await db.rpc('get_mail_server_storage_summary')
  if (error) throw mapAtomicRpcError(error, 'Failed to read mail server storage summary')
  return data
}

export async function reserveMailboxQuota(db, { mailboxId, bytes, messageId = null }) {
  assertRpcAvailable(db, 'atomic quota reservation')
  const required = Math.max(0, Number(bytes || 0))
  const { data, error } = await db.rpc('reserve_mailbox_storage_quota', {
    p_mailbox_id: mailboxId,
    p_bytes: required,
    p_message_id: messageId,
  })
  if (error) throw mapAtomicRpcError(error, 'Failed to reserve mailbox storage quota')

  if (!data?.allowed) {
    const statusCode = String(data?.error || '').toLowerCase().includes('not active') ? 403 : 507
    throw new HttpError(
      statusCode,
      data?.error || 'Mailbox storage quota exceeded. Free space or request a quota increase.',
      { storage: data, requested_bytes: required }
    )
  }
  return data
}

export async function commitMailboxQuota(db, reservationId, actualBytes, messageId = null) {
  if (!reservationId) return
  assertRpcAvailable(db, 'atomic quota commit')
  const normalized = Math.max(0, Number(actualBytes || 0))
  const { error } = await db.rpc('commit_mailbox_storage_reservation', {
    p_reservation_id: reservationId,
    p_actual_bytes: normalized,
    p_message_id: messageId,
  })
  if (error) {
    throw new HttpError(409, `Failed to commit storage reservation: ${error.message}`)
  }
}

export async function releaseMailboxQuota(db, reservationId) {
  if (!reservationId) return
  try {
    assertRpcAvailable(db, 'quota reservation release')
    await db.rpc('release_mailbox_storage_reservation', {
      p_reservation_id: reservationId,
    })
  } catch (err) {
    console.error('[mailServer] Failed to release storage reservation:', err?.message || err)
  }
}

/** Resolve the authenticated user's own internal mailbox, enforcing active status if required. */
export async function requireUserMailbox(db, userId, { requireActive = true } = {}) {
  const { data: mailbox, error } = await db
    .from('internal_mailboxes')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw mapSupabaseError(error, 'Failed to load mailbox')
  if (!mailbox) {
    throw new HttpError(403, 'No internal @tejaskpai.com mailbox has been provisioned for your account.')
  }
  if (requireActive && mailbox.status !== 'active') {
    throw new HttpError(403, `Your mailbox is currently ${mailbox.status} and cannot access mail operations.`)
  }
  return mailbox
}

/** Remove Storage objects and record completion or recoverable error in cleanup queue. */
export async function cleanupStorageObjectsAndQueue(db, storage, paths) {
  const cleanPaths = (paths || []).filter(Boolean)
  if (!cleanPaths.length) return { completed: 0, failed: 0 }

  if (!storage) {
    for (const storagePath of cleanPaths) {
      await db
        .from('mail_storage_cleanup_queue')
        .update({ last_error: 'Storage client unavailable' })
        .eq('storage_path', storagePath)
        .eq('status', 'pending')
    }
    return { completed: 0, failed: cleanPaths.length }
  }

  const { error: rmErr } = await storage.from(MAILBOX_ATTACHMENTS_BUCKET).remove(cleanPaths)
  if (!rmErr) {
    const nowIso = new Date().toISOString()
    for (const storagePath of cleanPaths) {
      await db
        .from('mail_storage_cleanup_queue')
        .update({
          status: 'completed',
          last_error: null,
          processed_at: nowIso,
        })
        .eq('storage_path', storagePath)
        .in('status', ['pending', 'failed'])
    }
    return { completed: cleanPaths.length, failed: 0 }
  }

  for (const storagePath of cleanPaths) {
    await db
      .from('mail_storage_cleanup_queue')
      .update({
        last_error: String(rmErr.message || rmErr).slice(0, 300),
      })
      .eq('storage_path', storagePath)
      .in('status', ['pending', 'failed'])
  }
  return { completed: 0, failed: cleanPaths.length }
}

// ============================================================================
// Admin Mail Server Management
// ============================================================================

export async function getAdminMailOverview(db, adminUser) {
  assertAdminUser(adminUser)

  const [settings, summary, { data: mailboxes, error: mbErr }, { data: users, error: uErr }, { data: cleanupRows, error: clErr }] =
    await Promise.all([
      getMailServerSettings(db),
      getMailServerStorageSummary(db),
      db.from('internal_mailboxes').select('*').order('created_at', { ascending: false }),
      db
        .from('users')
        .select('id, email, full_name, role, job_title, avatar_initials, is_active')
        .order('full_name', { ascending: true }),
      db
        .from('mail_storage_cleanup_queue')
        .select('id, status')
        .in('status', ['pending', 'failed'])
        .lt('attempts', MAX_CLEANUP_ATTEMPTS),
    ])

  if (mbErr) throw mapSupabaseError(mbErr, 'Failed to load provisioned mailboxes')
  if (uErr) throw mapSupabaseError(uErr, 'Failed to load workspace users')
  if (clErr) throw mapSupabaseError(clErr, 'Failed to inspect cleanup queue')

  const userMap = new Map((users || []).map((u) => [u.id, u]))
  const provisionedUserIds = new Set((mailboxes || []).map((m) => m.user_id))

  const enrichedMailboxes = []
  for (const mb of mailboxes || []) {
    const storage = await getMailboxStorageUsage(db, mb)
    enrichedMailboxes.push({
      ...mb,
      user: userMap.get(mb.user_id) || null,
      storage,
    })
  }

  const eligibleUsers = (users || []).filter((u) => u.is_active && !provisionedUserIds.has(u.id))

  return {
    settings,
    summary,
    mailboxes: enrichedMailboxes,
    eligible_users: eligibleUsers,
    cleanup_queue_pending: (cleanupRows || []).length,
  }
}

export async function provisionInternalMailbox(db, adminUser, payload) {
  assertAdminUser(adminUser)
  assertValidUuid(payload?.user_id, 'user_id')

  const settings = await getMailServerSettings(db)
  const companyDomain = String(settings.default_domain || COMPANY_MAIL_DOMAIN).trim().toLowerCase()

  const rawLocal = String(payload?.local_part || '').trim().toLowerCase()
  if (!rawLocal || rawLocal.includes('@')) {
    throw new HttpError(400, `Enter only the mailbox username; domain is locked to @${companyDomain}.`)
  }
  if (!LOCAL_PART_RE.test(rawLocal) || rawLocal.includes('..')) {
    throw new HttpError(
      400,
      'Mailbox username must be 2–64 lowercase alphanumeric characters, dots, hyphens, or underscores (no "..").'
    )
  }

  if (payload?.domain && String(payload.domain).trim().toLowerCase() !== companyDomain) {
    throw new HttpError(400, `Internal mailbox domain must be ${companyDomain}.`)
  }

  const { data: targetUser, error: userErr } = await db
    .from('users')
    .select('id, email, full_name, role, is_active')
    .eq('id', payload.user_id)
    .maybeSingle()

  if (userErr) throw mapSupabaseError(userErr, 'Failed to look up target user')
  if (!targetUser) throw new HttpError(404, 'Target workspace user not found.')
  if (!targetUser.is_active) {
    throw new HttpError(400, 'Cannot provision a mailbox for an inactive user.')
  }

  const { data: existingForUser, error: exUserErr } = await db
    .from('internal_mailboxes')
    .select('id')
    .eq('user_id', targetUser.id)
    .maybeSingle()
  if (exUserErr) throw mapSupabaseError(exUserErr, 'Failed to verify existing user mailbox')
  if (existingForUser) {
    throw new HttpError(409, 'This user already has a provisioned internal mailbox.')
  }

  const requestedEmail = `${rawLocal}@${companyDomain}`
  const { data: existingEmail, error: exMailErr } = await db
    .from('internal_mailboxes')
    .select('id')
    .eq('email_address', requestedEmail)
    .maybeSingle()
  if (exMailErr) throw mapSupabaseError(exMailErr, 'Failed to verify mailbox address uniqueness')
  if (existingEmail) {
    throw new HttpError(409, `Mailbox address ${requestedEmail} is already assigned.`)
  }

  let accountType = payload?.account_type
  if (targetUser.role === 'admin') {
    if (accountType && accountType !== 'admin') {
      throw new HttpError(400, 'Administrator accounts must use account_type = admin.')
    }
    accountType = 'admin'
  } else {
    if (!accountType) accountType = 'employee'
    if (accountType === 'admin') {
      throw new HttpError(400, 'Non-admin users cannot be assigned account_type = admin.')
    }
    if (!['employee', 'student'].includes(accountType)) {
      throw new HttpError(400, 'account_type must be employee or student.')
    }
  }

  const quotaBytes =
    payload?.quota_bytes !== undefined && payload?.quota_bytes !== null
      ? Number(payload.quota_bytes)
      : Number(settings.default_quota_bytes || DEFAULT_MAILBOX_QUOTA_BYTES)

  if (!Number.isSafeInteger(quotaBytes) || quotaBytes <= 0) {
    throw new HttpError(400, 'quota_bytes must be a positive integer.')
  }

  const displayName = String(payload?.display_name || targetUser.full_name || rawLocal).trim()
  if (displayName.length < 2) {
    throw new HttpError(400, 'Display name must be at least 2 characters.')
  }

  const { data: mailbox, error: insertErr } = await db
    .from('internal_mailboxes')
    .insert({
      user_id: targetUser.id,
      display_name: displayName,
      account_type: accountType,
      local_part: rawLocal,
      domain: companyDomain,
      email_address: requestedEmail,
      status: 'active',
      quota_bytes: quotaBytes,
      provisioned_by: adminUser.id,
    })
    .select('*')
    .single()

  if (insertErr) throw mapSupabaseError(insertErr, 'Failed to provision internal mailbox')

  await logActivity(db, {
    actor: adminUser,
    action: 'mail.mailbox_provisioned',
    entityType: 'internal_mailbox',
    entityId: mailbox.id,
    summary: `Provisioned mailbox ${mailbox.email_address} for ${targetUser.full_name}`,
    metadata: {
      mailbox_id: mailbox.id,
      target_user_id: targetUser.id,
      email_address: mailbox.email_address,
      account_type: mailbox.account_type,
      quota_bytes: mailbox.quota_bytes,
    },
  })

  return {
    ...mailbox,
    user: targetUser,
    storage: await getMailboxStorageUsage(db, mailbox),
  }
}

export async function updateInternalMailboxStatus(db, adminUser, mailboxId, nextStatus) {
  assertAdminUser(adminUser)
  assertValidUuid(mailboxId, 'mailbox ID')
  if (!['active', 'suspended', 'revoked'].includes(nextStatus)) {
    throw new HttpError(400, 'status must be active, suspended, or revoked.')
  }

  const { data: existing, error: findErr } = await db
    .from('internal_mailboxes')
    .select('*')
    .eq('id', mailboxId)
    .maybeSingle()
  if (findErr) throw mapSupabaseError(findErr, 'Failed to load mailbox')
  if (!existing) throw new HttpError(404, 'Mailbox not found.')

  if (nextStatus === 'active') {
    const { data: owner, error: ownerErr } = await db
      .from('users')
      .select('id, is_active')
      .eq('id', existing.user_id)
      .maybeSingle()
    if (ownerErr) throw mapSupabaseError(ownerErr, 'Failed to verify mailbox owner status')
    if (!owner?.is_active) {
      throw new HttpError(400, 'Cannot reactivate mailbox while its user account is inactive.')
    }
  }

  const nowIso = new Date().toISOString()
  const patch = {
    status: nextStatus,
    suspended_at: nextStatus === 'suspended' ? existing.suspended_at || nowIso : nextStatus === 'active' ? null : existing.suspended_at,
    revoked_at: nextStatus === 'revoked' ? existing.revoked_at || nowIso : nextStatus === 'active' ? null : existing.revoked_at,
  }

  const { data: updated, error: updateErr } = await db
    .from('internal_mailboxes')
    .update(patch)
    .eq('id', mailboxId)
    .select('*')
    .single()
  if (updateErr) throw mapSupabaseError(updateErr, 'Failed to update mailbox status')

  await logActivity(db, {
    actor: adminUser,
    action: 'mail.mailbox_status_changed',
    entityType: 'internal_mailbox',
    entityId: updated.id,
    summary: `Changed mailbox ${updated.email_address} status from ${existing.status} to ${nextStatus}`,
    metadata: {
      mailbox_id: updated.id,
      previous_status: existing.status,
      new_status: nextStatus,
    },
  })

  return updated
}

export async function updateInternalMailboxQuota(db, adminUser, mailboxId, quotaBytes) {
  assertAdminUser(adminUser)
  assertValidUuid(mailboxId, 'mailbox ID')

  const parsedQuota = Number(quotaBytes)
  if (!Number.isSafeInteger(parsedQuota) || parsedQuota <= 0) {
    throw new HttpError(400, 'quota_bytes must be a positive integer.')
  }

  const { data: existing, error: findErr } = await db
    .from('internal_mailboxes')
    .select('*')
    .eq('id', mailboxId)
    .maybeSingle()
  if (findErr) throw mapSupabaseError(findErr, 'Failed to load mailbox')
  if (!existing) throw new HttpError(404, 'Mailbox not found.')

  const { data: updated, error: updateErr } = await db
    .from('internal_mailboxes')
    .update({ quota_bytes: parsedQuota })
    .eq('id', mailboxId)
    .select('*')
    .single()
  if (updateErr) throw mapSupabaseError(updateErr, 'Failed to update mailbox quota')

  const storage = await getMailboxStorageUsage(db, updated)

  await logActivity(db, {
    actor: adminUser,
    action: 'mail.mailbox_quota_updated',
    entityType: 'internal_mailbox',
    entityId: updated.id,
    summary: `Updated quota for ${updated.email_address}`,
    metadata: {
      mailbox_id: updated.id,
      previous_quota_bytes: existing.quota_bytes,
      new_quota_bytes: updated.quota_bytes,
    },
  })

  return { mailbox: updated, storage }
}

/** Retry backoff in ms for recoverable failed cleanup items (5s, 10s, 20s, 40s, capped at 5m). */
function computeCleanupBackoffMs(attempts) {
  if (!attempts || attempts <= 0) return 0
  return Math.min(300_000, 2 ** (attempts - 1) * 5000)
}

export async function processMailStorageCleanupQueue(
  db,
  storage,
  adminUser,
  { limit = 100, force = false } = {}
) {
  assertAdminUser(adminUser)
  const maxBatch = Math.min(Math.max(1, Number(limit || 100)), 500)

  const { data: candidates, error } = await db
    .from('mail_storage_cleanup_queue')
    .select('*')
    .in('status', ['pending', 'failed'])
    .lt('attempts', MAX_CLEANUP_ATTEMPTS)
    .order('created_at', { ascending: true })
    .limit(maxBatch)

  if (error) throw mapSupabaseError(error, 'Failed to load storage cleanup queue')
  const rows = candidates || []
  if (!rows.length) {
    return { processed: 0, completed: 0, failed: 0, skipped_backoff: 0 }
  }

  const nowMs = Date.now()
  let processed = 0
  let completed = 0
  let failed = 0
  let skippedBackoff = 0

  for (const row of rows) {
    const attemptsSoFar = Number(row.attempts || 0)
    if (!force && row.status === 'failed' && row.processed_at) {
      const lastAttemptMs = Date.parse(row.processed_at)
      const waitMs = computeCleanupBackoffMs(attemptsSoFar)
      if (!Number.isNaN(lastAttemptMs) && nowMs - lastAttemptMs < waitMs) {
        skippedBackoff += 1
        continue
      }
    }

    processed += 1
    const nextAttempts = attemptsSoFar + 1
    try {
      if (!storage) throw new Error('Storage client unavailable')
      const bucket = row.storage_bucket || MAILBOX_ATTACHMENTS_BUCKET
      const { error: rmErr } = await storage.from(bucket).remove([row.storage_path])
      if (rmErr) throw new Error(rmErr.message || String(rmErr))

      const { error: updErr } = await db
        .from('mail_storage_cleanup_queue')
        .update({
          status: 'completed',
          attempts: nextAttempts,
          last_error: null,
          processed_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      if (updErr) throw updErr
      completed += 1
    } catch (err) {
      const { error: failUpdErr } = await db
        .from('mail_storage_cleanup_queue')
        .update({
          status: 'failed',
          attempts: nextAttempts,
          last_error: String(err?.message || err).slice(0, 300),
          processed_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      if (failUpdErr) {
        console.error('[mailServer] Failed to update cleanup queue row:', failUpdErr.message || failUpdErr)
      }
      failed += 1
    }
  }

  await logActivity(db, {
    actor: adminUser,
    action: 'mail.storage_cleanup_ran',
    entityType: 'mail_storage_cleanup_queue',
    summary: `Processed ${processed} queued mailbox attachment cleanup item(s)`,
    metadata: { processed, completed, failed, skipped_backoff: skippedBackoff },
  })

  return { processed, completed, failed, skipped_backoff: skippedBackoff }
}

// ============================================================================
// Employee / Student / User Mailbox Operations
// ============================================================================

async function countFolder(db, buildFilter) {
  const query = buildFilter(db.from('mail_mailbox_items').select('id', { count: 'exact', head: true }))
  const { count, error } = await query
  if (error) throw mapSupabaseError(error, 'Failed to count mailbox items')
  return Number(count || 0)
}

function escapeHtmlEntities(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Build the authoritative digital signature for the authenticated composer
 * (Admin or Employee) using their verified account name, designation, and company mailbox.
 */
export function buildUserDigitalSignature(user, mailbox = null) {
  const role = String(user?.role || mailbox?.account_type || 'employee').trim().toLowerCase()
  const name =
    String(user?.full_name || mailbox?.display_name || '').trim() ||
    (role === 'admin' ? 'Administrator' : 'Team Member')
  const designation =
    String(user?.job_title || '').trim() ||
    (role === 'admin' ? 'Administrator' : 'Employee')
  const email = String(mailbox?.email_address || user?.email || '').trim().toLowerCase()
  const company = COMPANY_BRAND_NAME
  const text = `--\n${DIGITAL_SIGNATURE_HEADER}\n${name}\n${designation} | ${company}${email ? `\n${email}` : ''}`
  return {
    name,
    designation,
    company,
    email,
    role,
    text,
  }
}

const TRAILING_DIGITAL_SIG_RE =
  /(?:^|\r?\n\r?\n?)--\r?\nDigital Signature\r?\n([^\r\n]+)\r?\n([^\r\n]+?) \| ([^\r\n]+)\r?\n([^\s\r\n@]+@[^\s\r\n]+)\s*$/

export function appendDigitalSignatureText(bodyText, signature) {
  if (!signature?.text) return String(bodyText ?? '')
  let base = String(bodyText ?? '').replace(/\s+$/, '')
  const match = base.match(TRAILING_DIGITAL_SIG_RE)
  if (match && String(match[4] || '').trim().toLowerCase() === String(signature.email || '').trim().toLowerCase()) {
    base = base.slice(0, match.index).replace(/\s+$/, '')
  }
  return base ? `${base}\n\n${signature.text}` : signature.text
}

export function appendDigitalSignatureHtml(bodyHtml, signature) {
  if (!bodyHtml || !signature?.name) return bodyHtml ?? null
  const sigMarker = 'data-digital-signature="true"'
  if (String(bodyHtml).includes(sigMarker)) return bodyHtml
  const block =
    `<div ${sigMarker}><hr />` +
    `<p><strong>${escapeHtmlEntities(signature.name)}</strong><br />` +
    `${escapeHtmlEntities(signature.designation)} | ${escapeHtmlEntities(signature.company)}` +
    `${signature.email ? `<br />${escapeHtmlEntities(signature.email)}` : ''}</p></div>`
  return `${bodyHtml}${block}`
}

export async function getMyMailboxOverview(db, user) {
  assertActiveCompanyUser(user)
  const settings = await getMailServerSettings(db)
  const { data: mailbox, error } = await db
    .from('internal_mailboxes')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle()

  if (error) throw mapSupabaseError(error, 'Failed to load mailbox')
  const signature = buildUserDigitalSignature(user, mailbox)
  if (!mailbox || mailbox.status !== 'active') {
    return {
      mailbox: mailbox || null,
      signature,
      settings,
      storage: null,
      counts: { Inbox: 0, InboxUnread: 0, Sent: 0, Drafts: 0, Trash: 0, Archived: 0 },
    }
  }

  const [inboxCount, inboxUnreadCount, sentCount, draftsCount, trashCount, archivedCount, storage] =
    await Promise.all([
      countFolder(db, (q) => q.eq('mailbox_id', mailbox.id).eq('folder', 'Inbox').eq('is_archived', false)),
      countFolder(db, (q) =>
        q.eq('mailbox_id', mailbox.id).eq('folder', 'Inbox').eq('is_archived', false).eq('is_unread', true)
      ),
      countFolder(db, (q) => q.eq('mailbox_id', mailbox.id).eq('folder', 'Sent').eq('is_archived', false)),
      countFolder(db, (q) => q.eq('mailbox_id', mailbox.id).eq('folder', 'Drafts').eq('is_archived', false)),
      countFolder(db, (q) => q.eq('mailbox_id', mailbox.id).eq('folder', 'Trash')),
      countFolder(db, (q) => q.eq('mailbox_id', mailbox.id).eq('is_archived', true).neq('folder', 'Trash')),
      getMailboxStorageUsage(db, mailbox),
    ])

  return {
    mailbox,
    signature,
    settings,
    storage,
    counts: {
      Inbox: inboxCount,
      InboxUnread: inboxUnreadCount,
      Sent: sentCount,
      Drafts: draftsCount,
      Trash: trashCount,
      Archived: archivedCount,
    },
  }
}

export async function searchActiveMailboxDirectory(db, user, search = '', { systemDb = null } = {}) {
  assertActiveCompanyUser(user)
  assertRpcAvailable(db, 'active mailbox directory lookup')
  const needle = String(search || '').trim().toLowerCase()

  const { data, error } = await db.rpc('list_active_mailbox_directory')
  if (error) throw mapSupabaseError(error, 'Failed to load active mailbox directory')

  let entries = (data || []).map((entry) => ({
    id: entry.id,
    display_name: entry.display_name,
    email_address: entry.email_address,
    account_type: entry.account_type,
  }))

  // Exclude mailboxes belonging to deactivated portal user accounts
  const lookupDb = systemDb || db
  if (lookupDb && entries.length > 0) {
    const [{ data: mbRows }, { data: activeUserRows }] = await Promise.all([
      lookupDb.from('internal_mailboxes').select('id, user_id').eq('status', 'active'),
      lookupDb.from('users').select('id, is_active').eq('is_active', true),
    ])
    if (Array.isArray(mbRows) && mbRows.length > 0 && Array.isArray(activeUserRows)) {
      const activeUserIds = new Set(activeUserRows.map((u) => u.id))
      const inactiveMailboxIds = new Set(
        mbRows.filter((m) => m.user_id && !activeUserIds.has(m.user_id)).map((m) => m.id)
      )
      if (inactiveMailboxIds.size > 0) {
        entries = entries.filter((entry) => !inactiveMailboxIds.has(entry.id))
      }
    }
  }

  if (!needle) return entries
  return entries.filter(
    (entry) =>
      String(entry.display_name || '').toLowerCase().includes(needle) ||
      String(entry.email_address || '').toLowerCase().includes(needle)
  )
}

async function hydrateItemsForMailbox(db, mailbox, items, includeBccForSenderUserId) {
  if (!items.length) return []
  const msgIds = [...new Set(items.map((i) => i.message_id).filter(Boolean))]

  const [{ data: messages, error: msgErr }, { data: attachments, error: attErr }] = await Promise.all([
    db.from('mail_messages').select('*').in('id', msgIds),
    db
      .from('mail_attachments')
      .select('id, message_id, file_name, safe_file_name, mime_type, size_bytes, is_validated, validation_status, created_at')
      .in('message_id', msgIds),
  ])
  if (msgErr) throw mapSupabaseError(msgErr, 'Failed to load mail messages')
  if (attErr) throw mapSupabaseError(attErr, 'Failed to load mail attachments')

  const senderOwnedMsgIds = (messages || [])
    .filter((m) => m.sender_user_id === includeBccForSenderUserId && m.sender_mailbox_id === mailbox.id)
    .map((m) => m.id)

  const bccByMessage = new Map()
  if (senderOwnedMsgIds.length > 0) {
    const { data: bccRows, error: bccErr } = await db
      .from('mail_message_bcc')
      .select('message_id, bcc_emails')
      .in('message_id', senderOwnedMsgIds)
    if (bccErr) throw mapSupabaseError(bccErr, 'Failed to load message BCC recipients')
    for (const row of bccRows || []) {
      bccByMessage.set(row.message_id, normalizeEmailArray(row.bcc_emails))
    }
  }

  const msgMap = new Map((messages || []).map((m) => [m.id, m]))
  const attMap = new Map()
  for (const att of attachments || []) {
    const arr = attMap.get(att.message_id) || []
    arr.push(att)
    attMap.set(att.message_id, arr)
  }

  return items
    .map((item) => {
      const msg = msgMap.get(item.message_id)
      if (!msg) return null
      const isSender = msg.sender_user_id === includeBccForSenderUserId && msg.sender_mailbox_id === mailbox.id
      return {
        ...item,
        message: {
          ...msg,
          ...(isSender ? { bcc_emails: bccByMessage.get(msg.id) || [] } : {}),
          attachments: attMap.get(msg.id) || [],
        },
      }
    })
    .filter(Boolean)
}

function buildFilteredItemsQuery(db, mailboxId, query, { countExact = false } = {}) {
  const folder = query.folder || 'Inbox'
  let q = db
    .from('mail_mailbox_items')
    .select('*', countExact ? { count: 'exact' } : undefined)
    .eq('mailbox_id', mailboxId)

  const archivedFilter = String(query.archived ?? '')
  if (archivedFilter === 'true' || folder === 'Archived') {
    q = q.eq('is_archived', true).neq('folder', 'Trash')
  } else {
    if (folder !== 'All') {
      q = q.eq('folder', folder)
    }
    if (archivedFilter === 'false' || (archivedFilter === '' && folder === 'Inbox')) {
      q = q.eq('is_archived', false)
    }
  }

  if (String(query.starred) === 'true') q = q.eq('is_starred', true)
  if (String(query.unread) === 'true') q = q.eq('is_unread', true)

  return q.order('created_at', { ascending: false })
}

export async function listMailboxMessages(db, user, query = {}) {
  assertActiveCompanyUser(user)
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })

  const folder = query.folder || 'Inbox'
  if (folder !== 'All' && folder !== 'Archived' && !MAIL_FOLDERS.includes(folder)) {
    throw new HttpError(400, `Invalid mail folder "${folder}".`)
  }

  const page = Math.max(1, Number(query.page || 1))
  const limit = Math.min(Math.max(1, Number(query.limit || 25)), 100)
  const needle = String(query.search || '').trim().toLowerCase()

  if (!needle) {
    const offset = (page - 1) * limit
    const dbQuery = buildFilteredItemsQuery(db, mailbox.id, query, { countExact: true }).range(
      offset,
      offset + limit - 1
    )
    const { data: pageItems, count, error } = await dbQuery
    if (error) throw mapSupabaseError(error, 'Failed to fetch mailbox items')

    const hydrated = await hydrateItemsForMailbox(db, mailbox, pageItems || [], user.id)
    return {
      items: hydrated,
      total: Number(count ?? hydrated.length),
      page,
      limit,
      mailbox_id: mailbox.id,
    }
  }

  // Batched search across >1,000 items without hitting PostgREST's single-call 1,000-row cap
  const matched = []
  const batchSize = 500
  const maxScan = 5000
  for (let offset = 0; offset < maxScan; offset += batchSize) {
    const { data: batch, error } = await buildFilteredItemsQuery(db, mailbox.id, query).range(
      offset,
      offset + batchSize - 1
    )
    if (error) throw mapSupabaseError(error, 'Failed to search mailbox items')
    if (!batch || batch.length === 0) break

    const hydratedBatch = await hydrateItemsForMailbox(db, mailbox, batch, user.id)
    for (const entry of hydratedBatch) {
      const m = entry.message || {}
      const haystack = [
        m.subject,
        m.snippet,
        m.body_text,
        m.from_email,
        m.from_name,
        ...(m.to_emails || []),
        ...(m.cc_emails || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (haystack.includes(needle)) matched.push(entry)
    }

    if (batch.length < batchSize) break
  }

  const total = matched.length
  const items = matched.slice((page - 1) * limit, page * limit)
  return { items, total, page, limit, mailbox_id: mailbox.id }
}

export async function getMailboxMessageDetail(db, user, itemIdOrMessageId) {
  assertActiveCompanyUser(user)
  assertValidUuid(itemIdOrMessageId, 'message item ID')
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })

  let { data: item, error: itemErr } = await db
    .from('mail_mailbox_items')
    .select('*')
    .eq('mailbox_id', mailbox.id)
    .eq('id', itemIdOrMessageId)
    .maybeSingle()
  if (itemErr) throw mapSupabaseError(itemErr, 'Failed to load mailbox item')

  if (!item) {
    const { data: byMsg, error: msgLookupErr } = await db
      .from('mail_mailbox_items')
      .select('*')
      .eq('mailbox_id', mailbox.id)
      .eq('message_id', itemIdOrMessageId)
      .order('created_at', { ascending: false })
      .limit(1)
    if (msgLookupErr) throw mapSupabaseError(msgLookupErr, 'Failed to load mailbox item')
    item = (byMsg && byMsg[0]) || null
  }

  if (!item) {
    throw new HttpError(404, 'Message not found in your mailbox.')
  }

  const [hydrated] = await hydrateItemsForMailbox(db, mailbox, [item], user.id)
  if (!hydrated) {
    throw new HttpError(404, 'Message record not found.')
  }

  // Scope thread query strictly to messages with this thread_id that belong to the caller's mailbox
  const { data: threadMsgs, error: threadMsgErr } = await db
    .from('mail_messages')
    .select('id')
    .eq('thread_id', hydrated.message.thread_id)
  if (threadMsgErr) throw mapSupabaseError(threadMsgErr, 'Failed to load thread messages')

  const threadMsgIds = (threadMsgs || []).map((m) => m.id)
  let threadItems = []
  if (threadMsgIds.length > 0) {
    const { data: myThreadItems, error: myThreadErr } = await db
      .from('mail_mailbox_items')
      .select('*')
      .eq('mailbox_id', mailbox.id)
      .in('message_id', threadMsgIds)
      .order('created_at', { ascending: true })
    if (myThreadErr) throw mapSupabaseError(myThreadErr, 'Failed to load mailbox thread items')
    threadItems = await hydrateItemsForMailbox(db, mailbox, myThreadItems || [], user.id)
  }

  let deliveries = []
  if (
    hydrated.message.sender_user_id === user.id &&
    hydrated.message.sender_mailbox_id === mailbox.id &&
    !hydrated.message.is_draft
  ) {
    const { data: deliveryRows, error: delErr } = await db
      .from('mail_deliveries')
      .select('id, recipient_email, delivery_scope, delivery_channel, status, delivered_at, last_error')
      .eq('message_id', hydrated.message.id)
    if (delErr) throw mapSupabaseError(delErr, 'Failed to load message deliveries')
    deliveries = deliveryRows || []
  }

  return {
    item: hydrated,
    thread: threadItems,
    deliveries,
  }
}

async function resolveReplyParentContext(db, mailbox, parentMessageId) {
  if (!parentMessageId) return { parentMessageId: null, threadId: crypto.randomUUID() }
  assertValidUuid(parentMessageId, 'parent_message_id')

  const { data: parentItem, error: pItemErr } = await db
    .from('mail_mailbox_items')
    .select('id, message_id')
    .eq('mailbox_id', mailbox.id)
    .eq('message_id', parentMessageId)
    .limit(1)
    .maybeSingle()
  if (pItemErr) throw mapSupabaseError(pItemErr, 'Failed to verify parent message access')

  if (!parentItem) {
    throw new HttpError(403, 'You are not authorized to reply to or forward this message.')
  }

  const { data: parentMsg, error: pMsgErr } = await db
    .from('mail_messages')
    .select('id, thread_id')
    .eq('id', parentMessageId)
    .maybeSingle()
  if (pMsgErr) throw mapSupabaseError(pMsgErr, 'Failed to load parent message')

  if (!parentMsg) throw new HttpError(404, 'Parent message not found.')
  return { parentMessageId: parentMsg.id, threadId: parentMsg.thread_id }
}

export async function saveMailDraft(db, user, payload, existingDraftId = null) {
  assertActiveCompanyUser(user)
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })

  const toEmails = normalizeRecipientList(payload?.to_emails)
  const ccEmails = normalizeRecipientList(payload?.cc_emails)
  const bccEmails = normalizeRecipientList(payload?.bcc_emails)
  const subject = String(payload?.subject || '').trim() || '(No subject)'
  const bodyText = String(payload?.body_text ?? '')
  const bodyHtml = sanitizeEmailHtml(payload?.body_html)
  const snippet = buildMessageSnippet(bodyText, bodyHtml)
  const newRawSize = computeRawMessageBytes(bodyText, bodyHtml)

  if (existingDraftId) {
    assertValidUuid(existingDraftId, 'draft message ID')

    const { data: existing, error: findErr } = await db
      .from('mail_messages')
      .select('*')
      .eq('id', existingDraftId)
      .maybeSingle()
    if (findErr) throw mapSupabaseError(findErr, 'Failed to load draft')
    if (!existing) throw new HttpError(404, 'Draft not found.')
    if (existing.sender_mailbox_id !== mailbox.id || existing.sender_user_id !== user.id) {
      throw new HttpError(403, 'You are not authorized to modify this draft.')
    }
    if (!existing.is_draft) {
      throw new HttpError(409, 'Sent messages cannot be modified as drafts.')
    }

    const oldRawSize = Number(existing.raw_size_bytes || 0)
    const deltaBytes = Math.max(0, newRawSize - oldRawSize)
    let reservation = null
    if (deltaBytes > 0) {
      reservation = await reserveMailboxQuota(db, {
        mailboxId: mailbox.id,
        bytes: deltaBytes,
        messageId: existing.id,
      })
    }

    try {
      const { data: updatedDraft, error: updErr } = await db
        .from('mail_messages')
        .update({
          from_name: mailbox.display_name,
          from_email: mailbox.email_address,
          to_emails: toEmails,
          cc_emails: ccEmails,
          subject,
          snippet,
          body_text: bodyText,
          body_html: bodyHtml,
          raw_size_bytes: newRawSize,
        })
        .eq('id', existing.id)
        .eq('is_draft', true)
        .select('*')
        .single()
      if (updErr) throw mapSupabaseError(updErr, 'Failed to update draft')

      const { error: bccErr } = await db.from('mail_message_bcc').upsert({
        message_id: existing.id,
        bcc_emails: bccEmails,
      })
      if (bccErr) throw mapSupabaseError(bccErr, 'Failed to save draft BCC recipients')

      if (reservation) {
        await commitMailboxQuota(db, reservation.reservation_id, deltaBytes, existing.id)
      }

      const { data: item, error: itemErr } = await db
        .from('mail_mailbox_items')
        .select('*')
        .eq('mailbox_id', mailbox.id)
        .eq('message_id', existing.id)
        .maybeSingle()
      if (itemErr) throw mapSupabaseError(itemErr, 'Failed to load draft mailbox item')

      return { draft: { ...updatedDraft, bcc_emails: bccEmails }, item }
    } catch (err) {
      await releaseMailboxQuota(db, reservation?.reservation_id)
      throw err
    }
  }

  const { parentMessageId, threadId } = await resolveReplyParentContext(db, mailbox, payload?.parent_message_id)
  const draftId = crypto.randomUUID()
  const reservation = await reserveMailboxQuota(db, {
    mailboxId: mailbox.id,
    bytes: newRawSize,
    messageId: null,
  })

  let insertedMessage = false
  try {
    const { data: draft, error: msgErr } = await db
      .from('mail_messages')
      .insert({
        id: draftId,
        thread_id: threadId,
        parent_message_id: parentMessageId,
        sender_mailbox_id: mailbox.id,
        sender_user_id: user.id,
        from_name: mailbox.display_name,
        from_email: mailbox.email_address,
        to_emails: toEmails,
        cc_emails: ccEmails,
        subject,
        snippet,
        body_text: bodyText,
        body_html: bodyHtml,
        raw_size_bytes: newRawSize,
        source_channel: 'internal',
        status: 'draft',
        is_draft: true,
      })
      .select('*')
      .single()
    if (msgErr) throw mapSupabaseError(msgErr, 'Failed to create draft')
    insertedMessage = true

    if (bccEmails.length > 0) {
      const { error: bccErr } = await db.from('mail_message_bcc').insert({
        message_id: draft.id,
        bcc_emails: bccEmails,
      })
      if (bccErr) throw mapSupabaseError(bccErr, 'Failed to save draft BCC recipients')
    }

    const { data: item, error: itemErr } = await db
      .from('mail_mailbox_items')
      .insert({
        mailbox_id: mailbox.id,
        message_id: draft.id,
        folder: 'Drafts',
        recipient_role: 'draft',
        is_unread: false,
      })
      .select('*')
      .single()
    if (itemErr) throw mapSupabaseError(itemErr, 'Failed to create draft mailbox item')

    await commitMailboxQuota(db, reservation.reservation_id, newRawSize, draft.id)

    return { draft: { ...draft, bcc_emails: bccEmails }, item }
  } catch (err) {
    if (insertedMessage) {
      const { error: rbErr } = await db.from('mail_messages').delete().eq('id', draftId)
      if (rbErr) {
        console.error('[mailServer] Failed to roll back draft insert:', rbErr.message || rbErr)
      }
    }
    await releaseMailboxQuota(db, reservation.reservation_id)
    throw err
  }
}

async function resolveInternalRecipientsPrecheck(db, settings, { toEmails, ccEmails, bccEmails }) {
  const companyDomain = String(settings.default_domain || COMPANY_MAIL_DOMAIN).trim().toLowerCase()

  const requested = []
  for (const email of toEmails) requested.push({ email, role: 'to' })
  for (const email of ccEmails) requested.push({ email, role: 'cc' })
  for (const email of bccEmails) requested.push({ email, role: 'bcc' })

  if (requested.length === 0) {
    throw new HttpError(400, 'At least one recipient (To, CC, or BCC) is required.')
  }

  const dedupedByEmail = new Map()
  for (const entry of requested) {
    if (!dedupedByEmail.has(entry.email)) {
      dedupedByEmail.set(entry.email, entry.role)
    }
  }

  if (dedupedByEmail.size > MAX_INTERNAL_RECIPIENTS) {
    throw new HttpError(
      400,
      `Recipient limit exceeded: maximum ${MAX_INTERNAL_RECIPIENTS} unique internal recipients per message.`
    )
  }

  const externalOrWrongDomain = [...dedupedByEmail.keys()].filter(
    (addr) => !addr.endsWith(`@${companyDomain}`)
  )
  if (externalOrWrongDomain.length > 0 && !settings.external_sending_enabled) {
    throw new HttpError(
      403,
      `External sending is disabled. All recipients must be internal @${companyDomain} mailboxes (rejected: ${externalOrWrongDomain.join(', ')}).`,
      { rejected_recipients: externalOrWrongDomain }
    )
  }

  return [...dedupedByEmail.keys()]
}

export async function sendInternalMail(db, user, payload) {
  assertActiveCompanyUser(user)
  assertRpcAvailable(db, 'atomic internal mail send')

  const senderMailbox = await requireUserMailbox(db, user.id, { requireActive: true })
  const settings = await getMailServerSettings(db)

  const draftMessageId = payload?.draft_message_id || null
  const parentMessageId = payload?.parent_message_id || null
  const clientRequestId = payload?.client_request_id
    ? String(payload.client_request_id).trim().slice(0, 80)
    : null

  let existingDraft = null
  if (draftMessageId) {
    assertValidUuid(draftMessageId, 'draft_message_id')
    const { data: draft, error: dErr } = await db
      .from('mail_messages')
      .select('*')
      .eq('id', draftMessageId)
      .maybeSingle()
    if (dErr) throw mapSupabaseError(dErr, 'Failed to load draft')
    if (!draft) throw new HttpError(404, 'Draft message not found.')
    if (draft.sender_mailbox_id !== senderMailbox.id || draft.sender_user_id !== user.id) {
      throw new HttpError(403, 'You are not authorized to send this draft.')
    }
    if (!draft.is_draft) {
      throw new HttpError(409, 'This draft has already been sent.')
    }
    existingDraft = draft
  } else if (parentMessageId) {
    await resolveReplyParentContext(db, senderMailbox, parentMessageId)
  }

  const toEmails = normalizeRecipientList(payload?.to_emails ?? existingDraft?.to_emails)
  const ccEmails = normalizeRecipientList(payload?.cc_emails ?? existingDraft?.cc_emails)
  let bccEmails = []
  if (payload?.bcc_emails !== undefined) {
    bccEmails = normalizeRecipientList(payload.bcc_emails)
  } else if (existingDraft) {
    const { data: draftBcc, error: bccErr } = await db
      .from('mail_message_bcc')
      .select('bcc_emails')
      .eq('message_id', existingDraft.id)
      .maybeSingle()
    if (bccErr) throw mapSupabaseError(bccErr, 'Failed to load draft BCC recipients')
    bccEmails = normalizeEmailArray(draftBcc?.bcc_emails)
  }

  const uniqueRecipients = await resolveInternalRecipientsPrecheck(db, settings, {
    toEmails,
    ccEmails,
    bccEmails,
  })

  if (uniqueRecipients.length > 0) {
    const { data: recMailboxes, error: recMbErr } = await db
      .from('internal_mailboxes')
      .select('id, user_id, email_address, status')
      .in('email_address', uniqueRecipients)
    if (recMbErr) throw mapSupabaseError(recMbErr, 'Failed to verify recipient mailboxes')

    const recUserIds = [...new Set((recMailboxes || []).map((m) => m.user_id).filter(Boolean))]
    if (recUserIds.length > 0) {
      const { data: recUsers, error: recUErr } = await db
        .from('users')
        .select('id, is_active')
        .in('id', recUserIds)
      if (recUErr) throw mapSupabaseError(recUErr, 'Failed to verify recipient user status')
      const activeUserIds = new Set((recUsers || []).filter((u) => u.is_active).map((u) => u.id))
      const inactiveRecipient = (recMailboxes || []).find((m) => m.user_id && !activeUserIds.has(m.user_id))
      if (inactiveRecipient) {
        throw new HttpError(400, `Cannot deliver to inactive user mailbox: ${inactiveRecipient.email_address}`)
      }
    }
  }

  const subject = String(payload?.subject ?? existingDraft?.subject ?? '').trim()
  if (!subject || subject === '(No subject)') {
    throw new HttpError(400, 'Email subject is required before sending.')
  }
  let bodyText = String(payload?.body_text ?? existingDraft?.body_text ?? '')
  const rawHtmlInput =
    payload?.body_html !== undefined ? payload.body_html : existingDraft?.body_html ?? null
  let bodyHtml = sanitizeEmailHtml(rawHtmlInput)

  if (payload?.include_signature === true) {
    const composerSignature = buildUserDigitalSignature(user, senderMailbox)
    bodyText = appendDigitalSignatureText(bodyText, composerSignature)
    if (bodyHtml) {
      bodyHtml = sanitizeEmailHtml(appendDigitalSignatureHtml(bodyHtml, composerSignature))
    }
  }

  const snippet = buildMessageSnippet(bodyText, bodyHtml)

  const { data: rpcResult, error: rpcErr } = await db.rpc('send_internal_mail_atomic', {
    p_sender_mailbox_id: senderMailbox.id,
    p_sender_user_id: user.id,
    p_draft_message_id: existingDraft ? existingDraft.id : null,
    p_parent_message_id: existingDraft ? existingDraft.parent_message_id : parentMessageId,
    p_to_emails: toEmails,
    p_cc_emails: ccEmails,
    p_bcc_emails: bccEmails,
    p_subject: subject,
    p_snippet: snippet,
    p_body_text: bodyText,
    p_body_html: bodyHtml,
    p_client_request_id: clientRequestId,
    p_max_recipients: MAX_INTERNAL_RECIPIENTS,
  })

  if (rpcErr) {
    throw mapAtomicRpcError(rpcErr, 'Failed to deliver internal mail')
  }

  return {
    message: {
      ...(rpcResult?.message || {}),
      bcc_emails: bccEmails,
    },
    sent_item: rpcResult?.sent_item || null,
    deliveries: rpcResult?.deliveries || [],
  }
}

async function verifyOwnedEditableDraft(db, mailbox, user, draftMessageId) {
  assertValidUuid(draftMessageId, 'draft message ID')
  const { data: draft, error: draftErr } = await db
    .from('mail_messages')
    .select('*')
    .eq('id', draftMessageId)
    .maybeSingle()
  if (draftErr) throw mapSupabaseError(draftErr, 'Failed to load draft message')
  if (!draft) throw new HttpError(404, 'Draft message not found.')
  if (draft.sender_mailbox_id !== mailbox.id || draft.sender_user_id !== user.id) {
    throw new HttpError(403, 'You are not authorized to attach files to this draft.')
  }
  if (!draft.is_draft) {
    throw new HttpError(409, 'Attachments can only be added to unsent drafts.')
  }
  return draft
}

/**
 * M-1 Step 1: Reserve quota and generate a single-use signed Storage upload URL
 * so attachments up to 25 MB bypass Vercel's 4.5 MB request body limit without
 * granting direct authenticated write policies on storage.objects.
 */
export async function prepareDraftAttachmentUpload(db, storage, user, draftMessageId, payload) {
  assertActiveCompanyUser(user)
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })
  const draft = await verifyOwnedEditableDraft(db, mailbox, user, draftMessageId)

  const expectedSize = Number(payload?.expected_size_bytes)
  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) {
    throw new HttpError(400, 'expected_size_bytes must be a positive integer.')
  }
  if (expectedSize > MAX_MAIL_ATTACHMENT_BYTES) {
    throw new HttpError(413, 'Attachment exceeds the 25 MB per-file size limit.')
  }
  if (!storage || typeof storage.from !== 'function') {
    throw new HttpError(503, 'Attachment storage client is unavailable.')
  }

  const cleanName = sanitizeAttachmentFileName(payload?.original_name)
  const storagePath = `${draft.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${cleanName}`
  assertValidMailboxStoragePath(draft.id, storagePath)

  const reservation = await reserveMailboxQuota(db, {
    mailboxId: mailbox.id,
    bytes: expectedSize,
    messageId: draft.id,
  })

  try {
    const bucketClient = storage.from(MAILBOX_ATTACHMENTS_BUCKET)
    if (typeof bucketClient.createSignedUploadUrl !== 'function') {
      throw new HttpError(503, 'Signed upload URL generation is unsupported by the storage client.')
    }
    const { data: signedData, error: signErr } = await bucketClient.createSignedUploadUrl(storagePath)
    if (signErr || !signedData?.signedUrl) {
      throw new HttpError(500, `Failed to prepare signed attachment upload: ${signErr?.message || 'Unknown error'}`)
    }

    return {
      reservation_id: reservation.reservation_id,
      draft_message_id: draft.id,
      storage_bucket: MAILBOX_ATTACHMENTS_BUCKET,
      storage_path: storagePath,
      safe_file_name: cleanName,
      signed_url: signedData.signedUrl,
      token: signedData.token || null,
      max_bytes: expectedSize,
    }
  } catch (err) {
    await releaseMailboxQuota(db, reservation.reservation_id)
    throw err
  }
}

/**
 * M-1 Step 2: Inspect actual stored object size in PostgreSQL storage.objects,
 * enforce <= reserved_bytes and <= 25 MB, record mail_attachments, and commit quota.
 */
export async function finalizeDraftAttachmentUpload(db, storage, user, draftMessageId, payload) {
  assertActiveCompanyUser(user)
  assertRpcAvailable(db, 'signed attachment verification')
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })
  const draft = await verifyOwnedEditableDraft(db, mailbox, user, draftMessageId)

  assertValidUuid(payload?.reservation_id, 'reservation_id')
  const storagePath = String(payload?.storage_path || '').trim()
  assertValidMailboxStoragePath(draft.id, storagePath)

  const { data: reservation, error: resErr } = await db
    .from('mail_storage_reservations')
    .select('*')
    .eq('id', payload.reservation_id)
    .eq('mailbox_id', mailbox.id)
    .eq('message_id', draft.id)
    .maybeSingle()

  if (resErr) throw mapSupabaseError(resErr, 'Failed to verify upload quota reservation')
  if (!reservation || reservation.status !== 'reserved') {
    throw new HttpError(409, 'Upload quota reservation is missing, expired, or already used.')
  }

  let insertedAttachmentId = null
  const rollbackUploadedObject = async () => {
    if (insertedAttachmentId) {
      await db.from('mail_attachments').delete().eq('id', insertedAttachmentId)
    }
    if (storage) {
      await cleanupStorageObjectsAndQueue(db, storage, [storagePath])
    }
    await releaseMailboxQuota(db, reservation.id)
  }

  try {
    const { data: objInfo, error: infoErr } = await db.rpc('get_mailbox_storage_object_info', {
      p_object_name: storagePath,
    })
    if (infoErr) throw mapAtomicRpcError(infoErr, 'Failed to verify stored attachment size')
    if (!objInfo?.exists) {
      throw new HttpError(404, 'Uploaded attachment object was not found in storage.')
    }

    const actualSize = Number(objInfo.size_bytes ?? -1)
    if (!Number.isFinite(actualSize) || actualSize <= 0) {
      throw new HttpError(400, 'Uploaded attachment file cannot be empty or unreadable.')
    }
    if (actualSize > MAX_MAIL_ATTACHMENT_BYTES) {
      throw new HttpError(413, 'Uploaded attachment exceeds the 25 MB per-file size limit.')
    }
    if (actualSize > Number(reservation.reserved_bytes || 0)) {
      throw new HttpError(
        409,
        'Uploaded attachment byte size exceeds the reserved quota for this upload.'
      )
    }

    const cleanName = sanitizeAttachmentFileName(payload?.original_name || storagePath.split('/').pop())
    const { data: attRow, error: attErr } = await db
      .from('mail_attachments')
      .insert({
        message_id: draft.id,
        uploaded_by_mailbox_id: mailbox.id,
        uploaded_by_user_id: user.id,
        file_name: String(payload?.original_name || cleanName).slice(0, 255),
        safe_file_name: cleanName,
        mime_type: String(objInfo.mime_type || payload?.mime_type || 'application/octet-stream').slice(0, 150),
        size_bytes: actualSize,
        checksum_sha256: payload?.checksum_sha256 ? String(payload.checksum_sha256).slice(0, 128) : null,
        is_validated: true,
        validation_status: 'passed',
        storage_bucket: MAILBOX_ATTACHMENTS_BUCKET,
        storage_path: storagePath,
      })
      .select('id, message_id, file_name, safe_file_name, mime_type, size_bytes, checksum_sha256, is_validated, validation_status, storage_bucket, storage_path, created_at')
      .single()
    if (attErr) throw mapSupabaseError(attErr, 'Failed to save attachment metadata')
    insertedAttachmentId = attRow.id

    await commitMailboxQuota(db, reservation.id, actualSize, draft.id)
    return { attachment: attRow }
  } catch (err) {
    await rollbackUploadedObject()
    throw err
  }
}

/** Direct Express multipart upload for small attachments (<= 4 MB Vercel payload compatible). */
export async function uploadDraftAttachment(db, storage, user, draftMessageId, file) {
  assertActiveCompanyUser(user)
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })

  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new HttpError(400, 'No attachment file provided in "file" field.')
  }

  const actualSize = file.buffer.length
  if (actualSize <= 0) {
    throw new HttpError(400, 'Attachment file cannot be empty.')
  }
  if (actualSize > MAX_PROXIED_ATTACHMENT_BYTES) {
    throw new HttpError(
      413,
      'Attachments larger than 4 MB must use the signed upload flow (/attachments/prepare and /attachments/finalize).'
    )
  }

  const draft = await verifyOwnedEditableDraft(db, mailbox, user, draftMessageId)

  const cleanName = sanitizeAttachmentFileName(file.originalname)
  const storagePath = `${draft.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${cleanName}`
  assertValidMailboxStoragePath(draft.id, storagePath)
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex')

  const reservation = await reserveMailboxQuota(db, {
    mailboxId: mailbox.id,
    bytes: actualSize,
    messageId: draft.id,
  })

  let uploadedToStorage = false
  let insertedAttachmentId = null
  try {
    if (!storage) {
      throw new HttpError(503, 'Attachment storage client is unavailable.')
    }
    const { error: upErr } = await storage
      .from(MAILBOX_ATTACHMENTS_BUCKET)
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype || 'application/octet-stream',
        upsert: false,
      })
    if (upErr) throw new HttpError(500, `Attachment storage upload failed: ${upErr.message}`)
    uploadedToStorage = true

    const { data: attRow, error: attErr } = await db
      .from('mail_attachments')
      .insert({
        message_id: draft.id,
        uploaded_by_mailbox_id: mailbox.id,
        uploaded_by_user_id: user.id,
        file_name: String(file.originalname || cleanName).slice(0, 255),
        safe_file_name: cleanName,
        mime_type: file.mimetype || 'application/octet-stream',
        size_bytes: actualSize,
        checksum_sha256: sha256,
        is_validated: true,
        validation_status: 'passed',
        storage_bucket: MAILBOX_ATTACHMENTS_BUCKET,
        storage_path: storagePath,
      })
      .select('id, message_id, file_name, safe_file_name, mime_type, size_bytes, checksum_sha256, is_validated, validation_status, storage_bucket, storage_path, created_at')
      .single()
    if (attErr) throw mapSupabaseError(attErr, 'Failed to save attachment metadata')
    insertedAttachmentId = attRow.id

    await commitMailboxQuota(db, reservation.reservation_id, actualSize, draft.id)
    return { attachment: attRow }
  } catch (err) {
    if (insertedAttachmentId) {
      await db.from('mail_attachments').delete().eq('id', insertedAttachmentId)
    }
    if (uploadedToStorage && storage) {
      await cleanupStorageObjectsAndQueue(db, storage, [storagePath])
    }
    await releaseMailboxQuota(db, reservation.reservation_id)
    throw err
  }
}

export async function deleteDraftAttachment(db, storage, user, draftMessageId, attachmentId) {
  assertActiveCompanyUser(user)
  assertValidUuid(draftMessageId, 'draft message ID')
  assertValidUuid(attachmentId, 'attachment ID')
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })

  const { data: draft, error: dErr } = await db
    .from('mail_messages')
    .select('id, sender_mailbox_id, sender_user_id, is_draft')
    .eq('id', draftMessageId)
    .maybeSingle()
  if (dErr) throw mapSupabaseError(dErr, 'Failed to load draft')
  if (!draft) throw new HttpError(404, 'Draft message not found.')
  if (draft.sender_mailbox_id !== mailbox.id || draft.sender_user_id !== user.id) {
    throw new HttpError(403, 'You are not authorized to remove attachments from this draft.')
  }
  if (!draft.is_draft) {
    throw new HttpError(409, 'Attachments on sent messages cannot be deleted directly.')
  }

  const { data: att, error: aErr } = await db
    .from('mail_attachments')
    .select('*')
    .eq('id', attachmentId)
    .eq('message_id', draft.id)
    .maybeSingle()
  if (aErr) throw mapSupabaseError(aErr, 'Failed to load attachment')
  if (!att) throw new HttpError(404, 'Attachment not found.')

  assertValidMailboxStoragePath(draft.id, att.storage_path)

  const { error: delErr } = await db.from('mail_attachments').delete().eq('id', att.id)
  if (delErr) throw mapSupabaseError(delErr, 'Failed to delete attachment metadata')

  await cleanupStorageObjectsAndQueue(db, storage, [att.storage_path])
  return { deleted: true, id: att.id }
}

export async function getAttachmentDownloadUrl(db, storage, user, attachmentId) {
  assertActiveCompanyUser(user)
  assertValidUuid(attachmentId, 'attachment ID')
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })

  const { data: att, error: attErr } = await db
    .from('mail_attachments')
    .select('*')
    .eq('id', attachmentId)
    .maybeSingle()
  if (attErr) throw mapSupabaseError(attErr, 'Failed to load attachment')
  if (!att) throw new HttpError(404, 'Attachment not found.')

  const { data: item, error: itemErr } = await db
    .from('mail_mailbox_items')
    .select('id')
    .eq('mailbox_id', mailbox.id)
    .eq('message_id', att.message_id)
    .limit(1)
    .maybeSingle()
  if (itemErr) throw mapSupabaseError(itemErr, 'Failed to verify attachment access')

  if (!item) {
    const { data: ownDraft, error: draftErr } = await db
      .from('mail_messages')
      .select('id')
      .eq('id', att.message_id)
      .eq('sender_mailbox_id', mailbox.id)
      .eq('sender_user_id', user.id)
      .eq('is_draft', true)
      .maybeSingle()
    if (draftErr) throw mapSupabaseError(draftErr, 'Failed to verify draft attachment access')
    if (!ownDraft) {
      throw new HttpError(403, 'You are not authorized to download this attachment.')
    }
  }

  if (att.storage_bucket !== MAILBOX_ATTACHMENTS_BUCKET) {
    throw new HttpError(403, 'Invalid attachment storage bucket.')
  }
  assertValidMailboxStoragePath(att.message_id, att.storage_path)

  if (!storage) throw new HttpError(503, 'Attachment storage client is unavailable.')
  const { data: signed, error: signErr } = await storage
    .from(att.storage_bucket)
    .createSignedUrl(att.storage_path, 60)
  if (signErr) throw new HttpError(500, `Failed to generate download link: ${signErr.message}`)

  return {
    signed_url: signed.signedUrl,
    file_name: att.file_name,
    mime_type: att.mime_type,
    size_bytes: att.size_bytes,
  }
}

export async function updateMailboxItemState(db, user, itemId, changes = {}) {
  assertActiveCompanyUser(user)
  assertValidUuid(itemId, 'mailbox item ID')
  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })

  const { data: existing, error: findErr } = await db
    .from('mail_mailbox_items')
    .select('*')
    .eq('id', itemId)
    .eq('mailbox_id', mailbox.id)
    .maybeSingle()
  if (findErr) throw mapSupabaseError(findErr, 'Failed to load mailbox item')
  if (!existing) throw new HttpError(404, 'Mailbox item not found.')

  const patch = {}
  if (changes.is_unread !== undefined) patch.is_unread = Boolean(changes.is_unread)
  if (changes.is_starred !== undefined) patch.is_starred = Boolean(changes.is_starred)
  if (changes.is_archived !== undefined) {
    if (Boolean(changes.is_archived) && existing.folder === 'Trash' && !changes.folder) {
      throw new HttpError(400, 'Restore the message from Trash before archiving it.')
    }
    patch.is_archived = Boolean(changes.is_archived)
  }

  if (changes.folder !== undefined) {
    if (!MAIL_FOLDERS.includes(changes.folder)) {
      throw new HttpError(400, `Invalid target folder "${changes.folder}".`)
    }
    if (changes.folder === 'Trash') {
      patch.folder = 'Trash'
      patch.deleted_at = existing.deleted_at || new Date().toISOString()
      patch.is_archived = false
    } else {
      const homeFolder =
        existing.recipient_role === 'sender'
          ? 'Sent'
          : existing.recipient_role === 'draft'
            ? 'Drafts'
            : 'Inbox'
      if (changes.folder !== homeFolder) {
        throw new HttpError(
          400,
          `Items with role "${existing.recipient_role}" can only be restored to "${homeFolder}" or moved to "Trash".`
        )
      }
      patch.folder = homeFolder
      patch.deleted_at = null
    }
  } else if (changes.restore === true) {
    const homeFolder =
      existing.recipient_role === 'sender'
        ? 'Sent'
        : existing.recipient_role === 'draft'
          ? 'Drafts'
          : 'Inbox'
    patch.folder = homeFolder
    patch.deleted_at = null
  }

  if (Object.keys(patch).length === 0) {
    return existing
  }

  const { data: updated, error: updErr } = await db
    .from('mail_mailbox_items')
    .update(patch)
    .eq('id', existing.id)
    .eq('mailbox_id', mailbox.id)
    .select('*')
    .single()
  if (updErr) throw mapSupabaseError(updErr, 'Failed to update mailbox item')
  return updated
}

/**
 * H-1: Atomic deletion via PostgreSQL RPC with FOR UPDATE locking so errors or
 * concurrent deletions can never falsely purge shared messages or attachments.
 */
export async function deleteMailboxItemOrDraft(db, storage, user, targetId, { byMessageId = false } = {}) {
  assertActiveCompanyUser(user)
  assertValidUuid(targetId, byMessageId ? 'draft message ID' : 'mailbox item ID')
  assertRpcAvailable(db, 'atomic mailbox item deletion')

  const mailbox = await requireUserMailbox(db, user.id, { requireActive: true })
  const { data: result, error: rpcErr } = await db.rpc('purge_mailbox_item_and_orphan_message', {
    p_mailbox_id: mailbox.id,
    p_target_id: targetId,
    p_by_message_id: Boolean(byMessageId),
  })

  if (rpcErr) {
    throw mapAtomicRpcError(rpcErr, 'Failed to delete mailbox item')
  }

  const paths = Array.isArray(result?.cleanup_paths) ? result.cleanup_paths : []
  if (paths.length > 0) {
    await cleanupStorageObjectsAndQueue(db, storage, paths)
  }

  return {
    deleted: true,
    id: result?.id || null,
    message_id: result?.message_id || null,
    purged_message: Boolean(result?.purged_message),
  }
}
