import crypto from 'node:crypto'
import { google } from 'googleapis'
import { DEFAULT_EMAIL_QUOTA_BYTES, env, isGoogleOAuthConfigured } from '../config/env.js'
import { HttpError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { decryptToken, encryptToken, validateEncryptionKeyConfig } from '../utils/tokenCrypto.js'

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
export const DEFAULT_HISTORICAL_FROM = '2026-01-01'
export const DEFAULT_HISTORICAL_TO = '2026-06-30'
export const DEFAULT_SYNC_LOCK_STALE_MINUTES = 30
export const DEFAULT_IMPORT_PAGE_SIZE = 20
export const DEFAULT_IMPORT_MAX_PAGES = 10
export const DEFAULT_SERVERLESS_MAX_PAGES = 2
export const DEFAULT_IMPORT_TIME_BUDGET_MS = 7000

export function validateGmailEncryptionConfig() {
  return validateEncryptionKeyConfig({
    encryptionKey: env.gmailTokenEncryptionKey,
    fallbackKey: env.supabaseServiceRoleKey,
  })
}

function getSigningSecret(overrideSecret) {
  return (
    overrideSecret ||
    env.gmailTokenEncryptionKey ||
    env.googleClientSecret ||
    env.supabaseServiceRoleKey ||
    'dev-ephemeral-state-secret'
  )
}

export function createOAuthStateManager({
  signingSecret,
  ttlMs = 10 * 60 * 1000,
  getDb,
  requirePersistentStore = false,
} = {}) {
  const inMemoryNonces = new Map()

  const pruneInMemoryExpired = (now) => {
    for (const [nonce, exp] of inMemoryNonces.entries()) {
      if (exp <= now) inMemoryNonces.delete(nonce)
    }
  }

  return {
    async issueState(userId, dbOverride) {
      if (!userId) {
        throw new HttpError(400, 'Authenticated user ID is required to initiate OAuth.')
      }
      const now = Date.now()
      const exp = now + ttlMs
      const nonce = crypto.randomBytes(16).toString('hex')
      const payload = {
        nonce,
        userId,
        iat: now,
        exp,
      }

      const storeDb = dbOverride || (typeof getDb === 'function' ? getDb() : null)
      if (storeDb) {
        const { error } = await storeDb.from('gmail_oauth_states').insert({
          nonce,
          user_id: userId,
          expires_at: new Date(exp).toISOString(),
        })
        if (error) {
          throw new HttpError(
            500,
            'Failed to persist OAuth state token. Verify Migration 010 (gmail_oauth_states) is applied.'
          )
        }
      } else if (requirePersistentStore) {
        throw new HttpError(500, 'Persistent OAuth state database store is required.')
      } else {
        pruneInMemoryExpired(now)
        inMemoryNonces.set(nonce, exp)
      }

      const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
      const sig = crypto
        .createHmac('sha256', getSigningSecret(signingSecret))
        .update(encoded)
        .digest('base64url')
      return `${encoded}.${sig}`
    },

    async verifyState(stateToken, dbOverride) {
      if (!stateToken || typeof stateToken !== 'string' || !stateToken.includes('.')) {
        throw new HttpError(400, 'Invalid OAuth state parameter.')
      }
      const [encoded, providedSig] = stateToken.split('.')
      if (!encoded || !providedSig) {
        throw new HttpError(400, 'Malformed OAuth state parameter.')
      }

      const expectedSig = crypto
        .createHmac('sha256', getSigningSecret(signingSecret))
        .update(encoded)
        .digest('base64url')

      const a = Buffer.from(providedSig)
      const b = Buffer.from(expectedSig)
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new HttpError(403, 'OAuth state signature mismatch.')
      }

      let payload
      try {
        payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
      } catch {
        throw new HttpError(400, 'Unreadable OAuth state payload.')
      }

      if (!payload?.nonce || !payload?.userId || !payload?.exp) {
        throw new HttpError(400, 'Incomplete OAuth state payload.')
      }
      if (Date.now() > payload.exp) {
        inMemoryNonces.delete(payload.nonce)
        throw new HttpError(400, 'OAuth state has expired. Please restart Gmail connection.')
      }

      const storeDb = dbOverride || (typeof getDb === 'function' ? getDb() : null)
      if (storeDb) {
        const { data: consumed, error } = await storeDb.rpc('consume_gmail_oauth_state', {
          p_nonce: payload.nonce,
          p_user_id: payload.userId,
        })
        if (error) {
          throw new HttpError(
            500,
            'Failed to verify persistent OAuth state. Verify Migration 010 (consume_gmail_oauth_state) is applied.'
          )
        }
        if (!consumed) {
          throw new HttpError(403, 'OAuth state has already been used, expired, or is unknown.')
        }
      } else if (requirePersistentStore) {
        throw new HttpError(500, 'Persistent OAuth state database store is required.')
      } else {
        if (!inMemoryNonces.has(payload.nonce)) {
          throw new HttpError(403, 'OAuth state has already been used or is unknown.')
        }
        inMemoryNonces.delete(payload.nonce)
      }

      return payload
    },
  }
}

export function buildGoogleOAuthUrl({ clientId, redirectUri, state, loginHint }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_READONLY_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  })
  if (loginHint) params.set('login_hint', loginHint)
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

export async function getEmailArchiveStorageStats(db, opts = {}) {
  const quotaBytes = Number(opts.quotaBytes ?? env.gmailStorageQuotaBytes ?? DEFAULT_EMAIL_QUOTA_BYTES)
  const includeProjectDocs = Boolean(opts.includeProjectDocs ?? env.gmailIncludeProjectDocsInQuota)

  if (typeof db.rpc === 'function') {
    const { data, error } = await db.rpc('get_email_archive_storage_usage', {
      p_quota_bytes: quotaBytes,
      p_include_project_docs: includeProjectDocs,
    })
    if (error) throw new HttpError(500, `Failed to calculate storage quota: ${error.message}`)
    const used = Number(data?.used_bytes || 0)
    const q = Number(data?.quota_bytes || quotaBytes)
    const percentUsed = q > 0 ? Math.min(100, Number(((used / q) * 100).toFixed(2))) : 0
    return {
      quota_bytes: q,
      used_bytes: used,
      available_bytes: Number(data?.available_bytes ?? Math.max(0, q - used)),
      percent_used: percentUsed,
      email_archive_bytes: Number(data?.email_archive_bytes || 0),
      attachment_bytes: Number(data?.attachment_bytes || 0),
      reserved_bytes: Number(data?.reserved_bytes || 0),
      project_documents_bytes: Number(data?.project_documents_bytes || 0),
      project_documents_excluded: Boolean(data?.project_documents_excluded ?? !includeProjectDocs),
      is_full: used >= q,
    }
  }

  const [{ data: emailsData, error: eErr }, { data: attachmentsData, error: aErr }] = await Promise.all([
    db.from('emails').select('raw_size_bytes'),
    db.from('email_attachments').select('size_bytes'),
  ])

  if (eErr) throw new HttpError(500, `Failed to calculate email archive usage: ${eErr.message}`)
  if (aErr) throw new HttpError(500, `Failed to calculate attachment usage: ${aErr.message}`)

  const emailArchiveBytes = (emailsData || []).reduce((sum, r) => sum + Number(r.raw_size_bytes || 0), 0)
  const attachmentBytes = (attachmentsData || []).reduce((sum, r) => sum + Number(r.size_bytes || 0), 0)

  let reservedBytes = 0
  const { data: resData } = await db
    .from('email_storage_reservations')
    .select('reserved_bytes, status')
    .eq('status', 'reserved')
  reservedBytes = (resData || []).reduce((sum, r) => sum + Number(r.reserved_bytes || 0), 0)

  let projectDocumentsBytes = 0
  if (includeProjectDocs) {
    const { data: docsData, error: dErr } = await db.from('project_documents').select('size_bytes')
    if (dErr) throw new HttpError(500, `Failed to calculate project document usage: ${dErr.message}`)
    projectDocumentsBytes = (docsData || []).reduce((sum, r) => sum + Number(r.size_bytes || 0), 0)
  }

  const usedBytes = emailArchiveBytes + attachmentBytes + reservedBytes + (includeProjectDocs ? projectDocumentsBytes : 0)
  const availableBytes = Math.max(0, quotaBytes - usedBytes)
  const percentUsed = quotaBytes > 0 ? Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(2))) : 0

  return {
    quota_bytes: quotaBytes,
    used_bytes: usedBytes,
    available_bytes: availableBytes,
    percent_used: percentUsed,
    email_archive_bytes: emailArchiveBytes,
    attachment_bytes: attachmentBytes,
    reserved_bytes: reservedBytes,
    project_documents_bytes: projectDocumentsBytes,
    project_documents_excluded: !includeProjectDocs,
    is_full: usedBytes >= quotaBytes,
  }
}

function isStaleSyncTimestamp(updatedAt, staleMinutes = DEFAULT_SYNC_LOCK_STALE_MINUTES) {
  if (!updatedAt) return false
  const ts = new Date(updatedAt).getTime()
  if (!Number.isFinite(ts)) return false
  const thresholdMs = Math.max(1, Number(staleMinutes || DEFAULT_SYNC_LOCK_STALE_MINUTES)) * 60 * 1000
  return Date.now() - ts > thresholdMs
}

export async function claimGmailSyncLock(db, options = null) {
  const opts =
    typeof options === 'string'
      ? { connectionId: options }
      : options && typeof options === 'object'
        ? options
        : {}
  const {
    connectionId = null,
    allowErrorRecovery = false,
    staleMinutes = DEFAULT_SYNC_LOCK_STALE_MINUTES,
  } = opts

  if (typeof db.rpc === 'function') {
    const { data, error } = await db.rpc('claim_gmail_sync_lock', {
      p_connection_id: connectionId,
      p_allow_error: Boolean(allowErrorRecovery),
      p_stale_minutes: Math.max(1, Number(staleMinutes || DEFAULT_SYNC_LOCK_STALE_MINUTES)),
    })
    if (error) throw new HttpError(500, `Failed to claim Gmail sync lock: ${error.message}`)
    const claimed = Array.isArray(data) ? data[0] : data
    if (!claimed) {
      throw new HttpError(409, 'Company Gmail is not connected or another import is already in progress.')
    }
    return claimed
  }

  // Fallback for non-RPC stubs: conditional update from Connected, authorized Error retry, or stale Syncing
  const { data: conn } = await db
    .from('gmail_connections')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const canClaimError = Boolean(allowErrorRecovery) && conn?.status === 'Error'
  const canRecoverStale = conn?.status === 'Syncing' && isStaleSyncTimestamp(conn.updated_at, staleMinutes)
  if (!conn || (conn.status !== 'Connected' && !canClaimError && !canRecoverStale)) {
    throw new HttpError(409, 'Company Gmail is not connected or another import is already in progress.')
  }

  const { data: updated, error } = await db
    .from('gmail_connections')
    .update({ status: 'Syncing', last_error: null, updated_at: new Date().toISOString() })
    .eq('id', conn.id)
    .eq('status', conn.status)
    .select('*')
    .maybeSingle()

  if (error || !updated) {
    throw new HttpError(409, 'Another Gmail import already claimed this connection.')
  }
  return updated
}

export async function resetStaleGmailSyncLock(db, { staleMinutes = DEFAULT_SYNC_LOCK_STALE_MINUTES } = {}) {
  const { data: conn, error } = await db
    .from('gmail_connections')
    .select('id, gmail_account_email, status, updated_at, last_error')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw new HttpError(500, `Failed to inspect Gmail connection: ${error.message}`)
  if (!conn || conn.status === 'Not Connected') {
    throw new HttpError(409, 'No Gmail connection is currently configured.')
  }
  if (conn.status === 'Syncing' && !isStaleSyncTimestamp(conn.updated_at, staleMinutes)) {
    throw new HttpError(409, 'Cannot reset an active Gmail import that is still running within the lock window.')
  }
  if (conn.status !== 'Syncing' && conn.status !== 'Error') {
    return { reset: false, connection: conn }
  }

  const { data: updated, error: updateErr } = await db
    .from('gmail_connections')
    .update({ status: 'Connected', last_error: null, updated_at: new Date().toISOString() })
    .eq('id', conn.id)
    .eq('status', conn.status)
    .select('id, gmail_account_email, status, updated_at, last_error')
    .maybeSingle()

  if (updateErr || !updated) {
    throw new HttpError(409, 'Gmail connection state changed concurrently; retry reset if still stalled.')
  }

  return { reset: true, connection: updated }
}

export async function reserveEmailStorageDelta(db, {
  reservationId,
  additionalBytes,
  quotaBytes,
  includeProjectDocs,
}) {
  const delta = Math.max(0, Number(additionalBytes || 0))
  if (!reservationId || delta <= 0) {
    return { allowed: true, reservation_id: reservationId, requested_bytes: 0 }
  }

  const effectiveQuota = Number(quotaBytes ?? env.gmailStorageQuotaBytes ?? DEFAULT_EMAIL_QUOTA_BYTES)
  const includeProj = Boolean(includeProjectDocs ?? env.gmailIncludeProjectDocsInQuota)

  if (typeof db.rpc === 'function') {
    const { data, error } = await db.rpc('reserve_email_storage_delta', {
      p_reservation_id: reservationId,
      p_additional_bytes: delta,
      p_quota_bytes: effectiveQuota,
      p_include_project_docs: includeProj,
    })
    if (error) throw new HttpError(500, `Failed to reserve additional email storage quota: ${error.message}`)
    if (!data?.allowed) {
      throw new HttpError(
        507,
        `Email archive storage quota (${(Number(data?.quota_bytes || effectiveQuota) / (1024 ** 3)).toFixed(2)} GB) exceeded after measuring actual attachment size. Upload aborted cleanly.`,
        { storage: data, incoming_bytes: delta }
      )
    }
    return data
  }

  const stats = await getEmailArchiveStorageStats(db, { quotaBytes: effectiveQuota, includeProjectDocs: includeProj })
  if (stats.used_bytes + delta > stats.quota_bytes) {
    throw new HttpError(
      507,
      `Email archive storage quota (${(stats.quota_bytes / (1024 ** 3)).toFixed(2)} GB) exceeded after measuring actual attachment size. Upload aborted cleanly.`,
      { storage: stats, incoming_bytes: delta }
    )
  }
  const { data: current } = await db
    .from('email_storage_reservations')
    .select('reserved_bytes')
    .eq('id', reservationId)
    .single()
  await db
    .from('email_storage_reservations')
    .update({ reserved_bytes: Number(current?.reserved_bytes || 0) + delta })
    .eq('id', reservationId)
  return { allowed: true, reservation_id: reservationId, requested_bytes: delta }
}

export async function reserveEmailStorageQuota(db, {
  bytes,
  syncRunId = null,
  gmailMessageId = null,
  quotaBytes,
  includeProjectDocs,
}) {
  const required = Math.max(0, Number(bytes || 0))
  const effectiveQuota = Number(quotaBytes ?? env.gmailStorageQuotaBytes ?? DEFAULT_EMAIL_QUOTA_BYTES)
  const includeProj = Boolean(includeProjectDocs ?? env.gmailIncludeProjectDocsInQuota)

  if (typeof db.rpc === 'function') {
    const { data, error } = await db.rpc('reserve_email_storage_quota', {
      p_bytes: required,
      p_sync_run_id: syncRunId,
      p_gmail_message_id: gmailMessageId,
      p_quota_bytes: effectiveQuota,
      p_include_project_docs: includeProj,
    })
    if (error) throw new HttpError(500, `Failed to reserve email storage quota: ${error.message}`)
    if (!data?.allowed) {
      throw new HttpError(
        507,
        `Email archive storage quota (${(Number(data?.quota_bytes || effectiveQuota) / (1024 ** 3)).toFixed(2)} GB) exceeded. Import paused without deleting existing emails or attachments.`,
        { storage: data, incoming_bytes: required }
      )
    }
    return data
  }

  // Fallback when running against minimal mock without rpc()
  const stats = await getEmailArchiveStorageStats(db, { quotaBytes: effectiveQuota, includeProjectDocs: includeProj })
  if (stats.used_bytes + required > stats.quota_bytes) {
    throw new HttpError(
      507,
      `Email archive storage quota (${(stats.quota_bytes / (1024 ** 3)).toFixed(2)} GB) exceeded. Import paused without deleting existing emails or attachments.`,
      { storage: stats, incoming_bytes: required }
    )
  }
  const { data: row, error } = await db
    .from('email_storage_reservations')
    .insert({
      sync_run_id: syncRunId,
      gmail_message_id: gmailMessageId,
      reserved_bytes: required,
      status: 'reserved',
    })
    .select('*')
    .single()
  if (error) throw new HttpError(500, `Failed to record storage reservation: ${error.message}`)
  return { allowed: true, reservation_id: row.id, quota_bytes: stats.quota_bytes }
}

export async function commitEmailStorageReservation(
  db,
  reservationId,
  actualBytes,
  { quotaBytes, includeProjectDocs } = {}
) {
  if (!reservationId) return
  const normalizedActual = Math.max(0, Number(actualBytes || 0))
  const effectiveQuota = Number(quotaBytes ?? env.gmailStorageQuotaBytes ?? DEFAULT_EMAIL_QUOTA_BYTES)
  const includeProj = Boolean(includeProjectDocs ?? env.gmailIncludeProjectDocsInQuota)

  if (typeof db.rpc === 'function') {
    const { error } = await db.rpc('commit_email_storage_reservation', {
      p_reservation_id: reservationId,
      p_actual_bytes: normalizedActual,
      p_quota_bytes: effectiveQuota,
      p_include_project_docs: includeProj,
    })
    if (error) {
      const msg = error.message || ''
      const statusCode = /quota|exceeds/i.test(msg)
        ? 507
        : /cannot be committed/i.test(msg)
          ? 409
          : 500
      throw new HttpError(statusCode, `Failed to commit storage reservation: ${msg}`)
    }
    return
  }
  await db
    .from('email_storage_reservations')
    .update({ status: 'committed', actual_bytes: normalizedActual })
    .eq('id', reservationId)
    .eq('status', 'reserved')
}

export async function releaseEmailStorageReservation(db, reservationId) {
  if (!reservationId) return
  if (typeof db.rpc === 'function') {
    await db.rpc('release_email_storage_reservation', { p_reservation_id: reservationId })
    return
  }
  await db
    .from('email_storage_reservations')
    .update({ status: 'released' })
    .eq('id', reservationId)
}

export async function getGmailConnectionStatus(db, opts = {}) {
  const oauthConfigured = opts.oauthConfigured !== undefined ? opts.oauthConfigured : isGoogleOAuthConfigured()
  const { data: conn } = await db
    .from('gmail_connections')
    .select('id, gmail_account_email, status, scope, connected_at, last_synced_at, last_history_id, last_error, storage_quota_bytes, updated_at')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const { data: syncHistory } = await db
    .from('email_sync_history')
    .select('*')
    .order('started_at', { ascending: false })
    .limit(20)

  const quotaBytes = conn?.storage_quota_bytes || opts.quotaBytes || env.gmailStorageQuotaBytes
  const storage = await getEmailArchiveStorageStats(db, {
    quotaBytes,
    includeProjectDocs: opts.includeProjectDocs,
  })

  const status = conn?.status || 'Not Connected'
  return {
    status,
    connected: status === 'Connected' || status === 'Syncing',
    authorization_pending: status === 'Not Connected',
    oauth_configured: oauthConfigured,
    scope: conn?.scope || GMAIL_READONLY_SCOPE,
    read_only: true,
    gmail_account_email: conn?.gmail_account_email || env.gmailAccountEmail || null,
    connected_at: conn?.connected_at || null,
    last_synced_at: conn?.last_synced_at || null,
    last_error: conn?.last_error || null,
    historical_range: {
      default_from: DEFAULT_HISTORICAL_FROM,
      default_to: DEFAULT_HISTORICAL_TO,
    },
    encryption: validateGmailEncryptionConfig(),
    storage,
    sync_history: syncHistory || [],
  }
}

export async function saveGmailOAuthTokens(db, { userId, gmailAccountEmail, accessToken, refreshToken, expiresAt, encryptionSecret }) {
  const encSecret = encryptionSecret || env.gmailTokenEncryptionKey || env.supabaseServiceRoleKey
  const encryptedAccess = encryptToken(accessToken, encSecret)
  const encryptedRefresh = refreshToken ? encryptToken(refreshToken, encSecret) : null

  const { data: existing } = await db
    .from('gmail_connections')
    .select('id')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const payload = {
    gmail_account_email: gmailAccountEmail || env.gmailAccountEmail || null,
    status: 'Connected',
    scope: GMAIL_READONLY_SCOPE,
    encrypted_access_token: encryptedAccess,
    ...(encryptedRefresh ? { encrypted_refresh_token: encryptedRefresh } : {}),
    token_expires_at: expiresAt || null,
    connected_by: userId,
    connected_at: new Date().toISOString(),
    last_error: null,
    storage_quota_bytes: env.gmailStorageQuotaBytes,
  }

  if (existing?.id) {
    const { data, error } = await db
      .from('gmail_connections')
      .update(payload)
      .eq('id', existing.id)
      .select('id, gmail_account_email, status, scope, connected_at, last_synced_at')
      .single()
    if (error) throw new HttpError(500, `Failed to update Gmail connection: ${error.message}`)
    return data
  }

  const { data, error } = await db
    .from('gmail_connections')
    .insert(payload)
    .select('id, gmail_account_email, status, scope, connected_at, last_synced_at')
    .single()
  if (error) throw new HttpError(500, `Failed to store Gmail connection: ${error.message}`)
  return data
}

function normalizeEmailList(list) {
  return (list || [])
    .map((e) => String(e || '').trim().toLowerCase())
    .filter(Boolean)
}

export async function matchClientByEmailAddresses(db, candidates, companyEmail) {
  const companyLower = String(companyEmail || '').trim().toLowerCase()
  const unique = [...new Set(normalizeEmailList(candidates))].filter((e) => e !== companyLower)
  if (unique.length === 0) return null

  const { data: clients } = await db
    .from('clients')
    .select('id, email, alternative_email')

  for (const addr of unique) {
    const match = (clients || []).find(
      (c) =>
        String(c.email || '').toLowerCase() === addr ||
        String(c.alternative_email || '').toLowerCase() === addr
    )
    if (match) return match.id
  }
  return null
}

function sanitizeAttachmentName(name) {
  return String(name || 'attachment')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'attachment'
}

/**
 * Unified, concurrency-safe email & attachment ingestion pipeline.
 * Always reserves quota atomically before uploading/inserting, reconciles actual
 * stored size on commit, and runs compensating cleanup on failure.
 */
export async function ingestEmailMessageWithQuota({
  db,
  storage,
  msg,
  gmailAccountEmail,
  syncRunId = null,
  quotaBytes,
  includeProjectDocs,
}) {
  // 1. Prevent duplicate messages before reserving quota
  const { data: existingMsg } = await db
    .from('emails')
    .select('id')
    .eq('gmail_message_id', msg.gmail_message_id)
    .maybeSingle()

  if (existingMsg) {
    return { skippedDuplicate: true, bytesStored: 0, attachmentsStored: 0, clientMatched: false, threadCreated: false }
  }

  const rawSize = Number(msg.raw_size_bytes ?? Buffer.byteLength(msg.body_text || msg.snippet || '', 'utf8'))
  const attachments = msg.attachments || []
  const estimatedAttachmentsBytes = attachments.reduce(
    (sum, a) => sum + Number(a.size_bytes ?? a.buffer?.length ?? 0),
    0
  )
  const initialReservedBytes = rawSize + estimatedAttachmentsBytes

  // 2. Atomically reserve expected bytes in PostgreSQL before any upload or insert
  const reservation = await reserveEmailStorageQuota(db, {
    bytes: initialReservedBytes,
    syncRunId,
    gmailMessageId: msg.gmail_message_id,
    quotaBytes,
    includeProjectDocs,
  })

  const bucket = env.gmailArchiveBucket || 'email-archives'
  const uploadedPaths = []
  let insertedEmailId = null
  let createdConversationId = null

  try {
    // 2b. Decode/measure actual attachment sizes up front BEFORE any storage upload or DB write.
    //     If actual bytes exceed the initial reservation, reserve the positive delta atomically first.
    const preparedAttachments = []
    let actualAttachmentsBytes = 0

    for (const att of attachments) {
      const rawBufferSource = typeof att.loadBuffer === 'function' ? await att.loadBuffer() : att.buffer
      const fileBuffer = Buffer.isBuffer(rawBufferSource)
        ? rawBufferSource
        : rawBufferSource?.type === 'Buffer' && Array.isArray(rawBufferSource.data)
          ? Buffer.from(rawBufferSource.data)
          : typeof rawBufferSource === 'string'
            ? Buffer.from(rawBufferSource, 'base64')
            : Buffer.alloc(0)
      const actualSize = Number(
        att.actual_size_bytes ?? (fileBuffer.length > 0 ? fileBuffer.length : att.size_bytes ?? 0)
      )
      actualAttachmentsBytes += actualSize
      preparedAttachments.push({
        att,
        fileBuffer,
        actualSize,
        cleanName: sanitizeAttachmentName(att.file_name),
      })
    }

    const totalActualBytes = rawSize + actualAttachmentsBytes
    if (totalActualBytes > initialReservedBytes) {
      await reserveEmailStorageDelta(db, {
        reservationId: reservation.reservation_id,
        additionalBytes: totalActualBytes - initialReservedBytes,
        quotaBytes,
        includeProjectDocs,
      })
    }
    // 3. Match client without creating duplicate clients
    const clientId = await matchClientByEmailAddresses(
      db,
      [msg.from_email, ...(msg.to_emails || []), ...(msg.cc_emails || [])],
      gmailAccountEmail
    )

    // 4. Find or create conversation thread
    let threadCreated = false
    let { data: conversation } = await db
      .from('conversations')
      .select('*')
      .eq('gmail_thread_id', msg.gmail_thread_id)
      .maybeSingle()

    if (!conversation) {
      const { data: createdConv, error: convErr } = await db
        .from('conversations')
        .insert({
          client_id: clientId,
          gmail_thread_id: msg.gmail_thread_id,
          subject: msg.subject || '(No subject)',
          snippet: msg.snippet || '',
          channel: 'email',
          last_message_at: msg.sent_at || new Date().toISOString(),
          message_count: 1,
          is_unread: Boolean(msg.is_unread),
          is_starred: Boolean(msg.is_starred),
        })
        .select('*')
        .single()
      if (convErr) throw new HttpError(500, `Failed to create conversation: ${convErr.message}`)
      conversation = createdConv
      createdConversationId = createdConv.id
      threadCreated = true
    } else {
      await db
        .from('conversations')
        .update({
          client_id: conversation.client_id || clientId,
          last_message_at: msg.sent_at || conversation.last_message_at,
          message_count: Number(conversation.message_count || 0) + 1,
        })
        .eq('id', conversation.id)
    }

    // 5. Store email metadata & body
    const direction =
      String(msg.from_email || '').toLowerCase() === String(gmailAccountEmail || '').toLowerCase()
        ? 'outgoing'
        : 'incoming'

    const { data: emailRow, error: emailErr } = await db
      .from('emails')
      .insert({
        conversation_id: conversation.id,
        client_id: clientId,
        gmail_message_id: msg.gmail_message_id,
        gmail_thread_id: msg.gmail_thread_id,
        direction,
        folder: msg.folder || (direction === 'outgoing' ? 'Sent' : 'Inbox'),
        from_name: msg.from_name || null,
        from_email: String(msg.from_email || '').toLowerCase(),
        to_emails: normalizeEmailList(msg.to_emails),
        cc_emails: normalizeEmailList(msg.cc_emails),
        bcc_emails: normalizeEmailList(msg.bcc_emails),
        subject: msg.subject || '(No subject)',
        snippet: msg.snippet || '',
        body_text: msg.body_text || '',
        body_html: msg.body_html || null,
        is_unread: Boolean(msg.is_unread),
        is_starred: Boolean(msg.is_starred),
        is_matched: Boolean(clientId),
        raw_size_bytes: rawSize,
        sent_at: msg.sent_at || new Date().toISOString(),
      })
      .select('*')
      .single()

    if (emailErr) throw new HttpError(500, `Failed to save email: ${emailErr.message}`)
    insertedEmailId = emailRow.id

    // 6. Store attachments in private email-archives bucket & record metadata
    let attachmentsStored = 0

    for (const item of preparedAttachments) {
      const { att, fileBuffer, actualSize, cleanName } = item
      const storagePath = `${emailRow.id}/${Date.now()}-${cleanName}`

      if (storage && fileBuffer.length > 0) {
        const { error: upErr } = await storage.from(bucket).upload(storagePath, fileBuffer, {
          contentType: att.mime_type || 'application/octet-stream',
          upsert: false,
        })
        if (upErr) throw new HttpError(500, `Failed to upload email attachment: ${upErr.message}`)
        uploadedPaths.push(storagePath)
      }

      const { error: attErr } = await db.from('email_attachments').insert({
        email_id: emailRow.id,
        gmail_attachment_id: att.gmail_attachment_id || null,
        file_name: att.file_name,
        mime_type: att.mime_type || 'application/octet-stream',
        size_bytes: actualSize,
        storage_bucket: bucket,
        storage_path: storagePath,
      })
      if (attErr) throw new HttpError(500, `Failed to record attachment metadata: ${attErr.message}`)

      attachmentsStored += 1
    }

    await commitEmailStorageReservation(db, reservation.reservation_id, totalActualBytes, {
      quotaBytes,
      includeProjectDocs,
    })

    return {
      skippedDuplicate: false,
      email: emailRow,
      bytesStored: totalActualBytes,
      attachmentsStored,
      clientMatched: Boolean(clientId),
      threadCreated,
    }
  } catch (err) {
    // Compensating cleanup: remove partial storage objects, rollback partial DB rows, & release reservation
    const cleanupErrors = []
    if (storage && uploadedPaths.length > 0) {
      try {
        const { error: rmErr } = await storage.from(bucket).remove(uploadedPaths)
        if (rmErr) cleanupErrors.push(`storage_remove: ${rmErr.message || rmErr}`)
      } catch (cleanupErr) {
        cleanupErrors.push(`storage_remove: ${cleanupErr.message || cleanupErr}`)
      }
    }
    if (insertedEmailId) {
      try {
        await db.from('email_attachments').delete().eq('email_id', insertedEmailId)
        await db.from('emails').delete().eq('id', insertedEmailId)
      } catch (cleanupErr) {
        cleanupErrors.push(`db_email_rollback: ${cleanupErr.message || cleanupErr}`)
      }
    }
    if (createdConversationId) {
      try {
        await db.from('conversations').delete().eq('id', createdConversationId)
      } catch (cleanupErr) {
        cleanupErrors.push(`db_conversation_rollback: ${cleanupErr.message || cleanupErr}`)
      }
    }
    try {
      await releaseEmailStorageReservation(db, reservation.reservation_id)
    } catch (cleanupErr) {
      cleanupErrors.push(`reservation_release: ${cleanupErr.message || cleanupErr}`)
    }
    if (cleanupErrors.length > 0) {
      err.cleanupErrors = cleanupErrors
      try {
        await logActivity(db, {
          actor: null,
          action: 'gmail.cleanup_partial_failure',
          entityType: 'email_storage_reservations',
          entityId: reservation.reservation_id || null,
          summary: `Partial cleanup error during failed email ingestion (${msg.gmail_message_id})`,
          metadata: {
            gmail_message_id: msg.gmail_message_id,
            reservation_id: reservation.reservation_id || null,
            uploaded_paths: uploadedPaths,
            cleanup_errors: cleanupErrors,
          },
        })
      } catch {
        // Ignore audit failure if DB itself is unavailable
      }
    }
    throw err
  }
}

export async function runHistoricalGmailImport({
  db,
  storage,
  gmailClient,
  actor,
  dateFrom = DEFAULT_HISTORICAL_FROM,
  dateTo = DEFAULT_HISTORICAL_TO,
  quotaBytes,
  includeProjectDocs,
  retryOfId = null,
  initialPageToken = null,
  pageSize = DEFAULT_IMPORT_PAGE_SIZE,
  maxPages = process.env.VERCEL ? DEFAULT_SERVERLESS_MAX_PAGES : DEFAULT_IMPORT_MAX_PAGES,
  timeBudgetMs = DEFAULT_IMPORT_TIME_BUDGET_MS,
}) {
  if (!gmailClient) {
    // Still verify connection status cleanly before throwing 503
    const { data: connCheck } = await db
      .from('gmail_connections')
      .select('status')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const isClaimableStatus =
      connCheck &&
      (connCheck.status === 'Connected' || (Boolean(retryOfId) && connCheck.status === 'Error'))
    if (!isClaimableStatus) {
      throw new HttpError(409, 'Company Gmail is not connected or another import is already in progress.')
    }
    throw new HttpError(503, 'Gmail API client is unavailable until Google OAuth tokens are active.')
  }

  // Atomically claim the Gmail connection ('Connected' -> 'Syncing', or authorized Error / stale lock recovery)
  const conn = await claimGmailSyncLock(db, {
    allowErrorRecovery: Boolean(retryOfId),
    staleMinutes: DEFAULT_SYNC_LOCK_STALE_MINUTES,
  })

  const { data: syncRun, error: syncErr } = await db
    .from('email_sync_history')
    .insert({
      user_id: actor?.id || null,
      gmail_account_email: conn.gmail_account_email,
      sync_type: 'full_backfill',
      status: 'running',
      date_from: dateFrom,
      date_to: dateTo,
      retry_of_id: retryOfId,
      next_page_token: initialPageToken,
      started_at: new Date().toISOString(),
    })
    .select('*')
    .single()

  if (syncErr) {
    await db.from('gmail_connections').update({ status: 'Connected' }).eq('id', conn.id)
    throw new HttpError(500, `Failed to start sync history entry: ${syncErr.message}`)
  }

  let messagesFetched = 0
  let threadsProcessed = 0
  let clientsMatched = 0
  let duplicatesSkipped = 0
  let attachmentsStored = 0
  let bytesStored = 0
  let currentPageToken = initialPageToken
  let pagesProcessed = 0
  const batchStartMs = Date.now()
  const effectiveMaxPages = Math.max(1, Number(maxPages || DEFAULT_IMPORT_MAX_PAGES))
  const effectiveBudgetMs = Math.max(500, Number(timeBudgetMs || DEFAULT_IMPORT_TIME_BUDGET_MS))

  try {
    do {
      const page = await gmailClient.listHistoricalMessages({
        dateFrom,
        dateTo,
        pageToken: currentPageToken,
        pageSize,
      })

      const messages = page?.messages || []
      for (const msg of messages) {
        messagesFetched += 1
        const res = await ingestEmailMessageWithQuota({
          db,
          storage,
          msg,
          gmailAccountEmail: conn.gmail_account_email,
          syncRunId: syncRun.id,
          quotaBytes: quotaBytes ?? conn.storage_quota_bytes,
          includeProjectDocs,
        })
        if (res.skippedDuplicate) {
          duplicatesSkipped += 1
        } else {
          if (res.threadCreated) threadsProcessed += 1
          if (res.clientMatched) clientsMatched += 1
          attachmentsStored += res.attachmentsStored
          bytesStored += res.bytesStored
        }
      }

      pagesProcessed += 1
      currentPageToken = page?.nextPageToken || null

      // Save incremental checkpoint after every page so failures/retries never lose progress
      await db
        .from('email_sync_history')
        .update({
          messages_fetched: messagesFetched,
          threads_processed: threadsProcessed,
          clients_matched: clientsMatched,
          duplicates_skipped: duplicatesSkipped,
          attachments_stored: attachmentsStored,
          bytes_stored: bytesStored,
          next_page_token: currentPageToken,
        })
        .eq('id', syncRun.id)

      if (
        currentPageToken &&
        (pagesProcessed >= effectiveMaxPages || Date.now() - batchStartMs >= effectiveBudgetMs)
      ) {
        break
      }
    } while (currentPageToken)

    const completedAt = new Date().toISOString()
    const hasMore = Boolean(currentPageToken)
    const { data: completedRun } = await db
      .from('email_sync_history')
      .update({
        status: 'completed',
        messages_fetched: messagesFetched,
        threads_processed: threadsProcessed,
        clients_matched: clientsMatched,
        duplicates_skipped: duplicatesSkipped,
        attachments_stored: attachmentsStored,
        bytes_stored: bytesStored,
        next_page_token: currentPageToken || null,
        completed_at: completedAt,
      })
      .eq('id', syncRun.id)
      .select('*')
      .single()

    await db
      .from('gmail_connections')
      .update({ status: 'Connected', last_synced_at: completedAt, last_error: null })
      .eq('id', conn.id)

    return {
      ...(completedRun || syncRun),
      has_more: hasMore,
    }
  } catch (err) {
    const errMsg = err?.message || 'Historical Gmail import failed'
    await db
      .from('email_sync_history')
      .update({
        status: 'failed',
        messages_fetched: messagesFetched,
        threads_processed: threadsProcessed,
        clients_matched: clientsMatched,
        duplicates_skipped: duplicatesSkipped,
        attachments_stored: attachmentsStored,
        bytes_stored: bytesStored,
        next_page_token: currentPageToken,
        error_message: errMsg,
        completed_at: new Date().toISOString(),
      })
      .eq('id', syncRun.id)

    await db
      .from('gmail_connections')
      .update({ status: 'Error', last_error: errMsg })
      .eq('id', conn.id)

    throw err
  }
}

function getSafeGoogleErrorMessage(err, fallback) {
  const apiErr = err?.response?.data
  if (typeof apiErr?.error_description === 'string' && apiErr.error_description.trim()) {
    return apiErr.error_description.trim()
  }
  if (typeof apiErr?.error === 'string' && apiErr.error.trim()) {
    return apiErr.error.trim()
  }
  return err?.message || fallback
}

function createGoogleOAuth2Client({ clientId, clientSecret, redirectUri, oauth2ClientFactory } = {}) {
  const effectiveId = (clientId || env.googleClientId || '').trim()
  const effectiveSecret = (clientSecret || env.googleClientSecret || '').trim()
  const effectiveRedirect = (redirectUri || env.googleRedirectUri || '').trim()

  if (!effectiveId || !effectiveSecret || !effectiveRedirect) {
    throw new HttpError(
      400,
      'Google OAuth credentials are incomplete. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.'
    )
  }

  if (oauth2ClientFactory) {
    return oauth2ClientFactory({
      clientId: effectiveId,
      clientSecret: effectiveSecret,
      redirectUri: effectiveRedirect,
    })
  }
  return new google.auth.OAuth2(effectiveId, effectiveSecret, effectiveRedirect)
}

export function createGoogleOAuthExchange({
  oauth2ClientFactory,
  gmailFactory,
  googleConfig,
} = {}) {
  return async function oauthExchange({ code, redirectUri }) {
    if (!code) {
      throw new HttpError(400, 'Missing Google authorization code.')
    }

    const oauth2Client = createGoogleOAuth2Client({
      clientId: googleConfig?.clientId,
      clientSecret: googleConfig?.clientSecret,
      redirectUri: redirectUri || googleConfig?.redirectUri,
      oauth2ClientFactory,
    })

    let tokens
    try {
      const tokenResp = await oauth2Client.getToken(String(code))
      tokens = tokenResp?.tokens
    } catch (err) {
      throw new HttpError(
        400,
        `Google OAuth token exchange failed: ${getSafeGoogleErrorMessage(err, 'Invalid or expired authorization code.')}`
      )
    }

    if (!tokens?.access_token) {
      throw new HttpError(502, 'Google OAuth response did not include an access token.')
    }

    oauth2Client.setCredentials(tokens)

    let profileEmail = null
    try {
      const gmail = gmailFactory
        ? gmailFactory(oauth2Client)
        : google.gmail({ version: 'v1', auth: oauth2Client })
      const profileResp = await gmail.users.getProfile({ userId: 'me' })
      profileEmail = profileResp?.data?.emailAddress || null
    } catch {
      // Fall back to configured GMAIL_ACCOUNT_EMAIL if profile lookup fails
      profileEmail = null
    }

    return {
      email: profileEmail || env.gmailAccountEmail || null,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || null,
      expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
    }
  }
}

export function buildGmailDateQuery(dateFrom = DEFAULT_HISTORICAL_FROM, dateTo = DEFAULT_HISTORICAL_TO) {
  const afterStr = String(dateFrom).replace(/-/g, '/')
  const endDate = new Date(`${dateTo}T00:00:00.000Z`)
  if (Number.isNaN(endDate.getTime())) {
    throw new HttpError(400, 'Invalid date_to for Gmail historical query.')
  }
  endDate.setUTCDate(endDate.getUTCDate() + 1)
  const beforeStr = endDate.toISOString().slice(0, 10).replace(/-/g, '/')
  return `after:${afterStr} before:${beforeStr}`
}

export function parseEmailAddressList(headerValue) {
  if (!headerValue) return []
  const raw = String(headerValue)
  const entries = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch === '"') {
      inQuotes = !inQuotes
      current += ch
    } else if (ch === ',' && !inQuotes) {
      if (current.trim()) entries.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim()) entries.push(current.trim())

  return entries
    .map((entry) => {
      const bracketMatch = entry.match(/^(.*?)<([^<>@\s]+@[^<>@\s]+)>$/)
      if (bracketMatch) {
        const displayName = bracketMatch[1].trim().replace(/^["']|["']$/g, '') || null
        const email = bracketMatch[2].trim().toLowerCase()
        return { name: displayName, email }
      }
      const plainMatch = entry.match(/([^\s<>,"']+@[^\s<>,"']+)/)
      if (!plainMatch) return null
      return { name: null, email: plainMatch[1].trim().toLowerCase() }
    })
    .filter(Boolean)
}

function decodeBase64UrlToBuffer(data) {
  if (!data) return Buffer.alloc(0)
  return Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

function decodeBase64UrlToUtf8(data) {
  return data ? decodeBase64UrlToBuffer(data).toString('utf8') : ''
}

export function extractGmailMimeContent(payload) {
  const textParts = []
  const htmlParts = []
  const attachments = []

  const walk = (part) => {
    if (!part) return
    const mimeType = String(part.mimeType || '').toLowerCase()
    const fileName = part.filename ? String(part.filename).trim() : ''
    const attachmentId = part.body?.attachmentId || null
    const bodyData = part.body?.data || null

    if (fileName || attachmentId) {
      attachments.push({
        gmail_attachment_id: attachmentId,
        file_name: fileName || `attachment-${attachments.length + 1}`,
        mime_type: mimeType || 'application/octet-stream',
        size_bytes: Number(part.body?.size || 0),
        inline_data: bodyData,
      })
    } else if (mimeType === 'text/plain' && bodyData) {
      textParts.push(decodeBase64UrlToUtf8(bodyData))
    } else if (mimeType === 'text/html' && bodyData) {
      htmlParts.push(decodeBase64UrlToUtf8(bodyData))
    }

    if (Array.isArray(part.parts)) {
      for (const child of part.parts) walk(child)
    }
  }

  walk(payload)
  return {
    bodyText: textParts.join('\n').trim(),
    bodyHtml: htmlParts.join('\n').trim() || null,
    attachments,
  }
}

function isTransientGoogleError(err) {
  const code = Number(err?.code || err?.status || err?.response?.status || 0)
  return code === 429 || code === 500 || code === 502 || code === 503 || code === 504
}

async function callWithGmailRetry(fn, { maxRetries = 2, baseDelayMs = 250 } = {}) {
  let attempt = 0
  for (;;) {
    try {
      return await fn()
    } catch (err) {
      if (attempt >= maxRetries || !isTransientGoogleError(err)) {
        throw err
      }
      const waitMs = baseDelayMs * (attempt + 1)
      await new Promise((r) => setTimeout(r, waitMs))
      attempt += 1
    }
  }
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length)
  let nextIdx = 0
  const runners = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx
      nextIdx += 1
      results[idx] = await worker(items[idx], idx)
    }
  })
  await Promise.all(runners)
  return results
}

export async function createLiveGmailClient(db, {
  oauth2ClientFactory,
  gmailFactory,
  encryptionSecret,
  googleConfig,
  retryDelayMs = 250,
} = {}) {
  const { data: conn, error } = await db
    .from('gmail_connections')
    .select('id, gmail_account_email, status, encrypted_access_token, encrypted_refresh_token, token_expires_at')
    .in('status', ['Connected', 'Syncing', 'Error'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    throw new HttpError(500, `Failed to load Gmail connection credentials: ${error.message}`)
  }
  if (!conn || !conn.encrypted_access_token) {
    throw new HttpError(409, 'Company Gmail is not connected. Authorize Gmail before importing.')
  }

  const encSecret = encryptionSecret || env.gmailTokenEncryptionKey || env.supabaseServiceRoleKey
  let accessToken
  let refreshToken = null
  try {
    accessToken = decryptToken(conn.encrypted_access_token, encSecret)
    refreshToken = conn.encrypted_refresh_token
      ? decryptToken(conn.encrypted_refresh_token, encSecret)
      : null
  } catch (decErr) {
    throw new HttpError(500, decErr?.message || 'Failed to decrypt stored Gmail OAuth tokens.')
  }

  const oauth2Client = createGoogleOAuth2Client({
    clientId: googleConfig?.clientId,
    clientSecret: googleConfig?.clientSecret,
    redirectUri: googleConfig?.redirectUri,
    oauth2ClientFactory,
  })

  const expiryMs = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : undefined
  oauth2Client.setCredentials({
    access_token: accessToken,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
    ...(expiryMs && !Number.isNaN(expiryMs) ? { expiry_date: expiryMs } : {}),
  })

  const persistRefreshedTokens = async (newTokens) => {
    if (!newTokens?.access_token && !newTokens?.refresh_token) return
    const patch = {}
    if (newTokens.access_token) {
      patch.encrypted_access_token = encryptToken(newTokens.access_token, encSecret)
    }
    if (newTokens.refresh_token) {
      patch.encrypted_refresh_token = encryptToken(newTokens.refresh_token, encSecret)
    }
    if (newTokens.expiry_date) {
      patch.token_expires_at = new Date(newTokens.expiry_date).toISOString()
    }
    await db.from('gmail_connections').update(patch).eq('id', conn.id)
  }

  if (typeof oauth2Client.on === 'function') {
    oauth2Client.on('tokens', (newTokens) => {
      persistRefreshedTokens(newTokens).catch((persistErr) => {
        console.error('[gmail] Failed to persist refreshed OAuth token:', persistErr?.message || persistErr)
      })
    })
  }

  // Proactively refresh expiring tokens when refresh_token is stored
  if (refreshToken && (!expiryMs || expiryMs <= Date.now() + 60 * 1000)) {
    try {
      const refreshed = await oauth2Client.refreshAccessToken()
      if (refreshed?.credentials) {
        oauth2Client.setCredentials(refreshed.credentials)
        await persistRefreshedTokens(refreshed.credentials)
      }
    } catch (refreshErr) {
      throw new HttpError(
        401,
        `Gmail OAuth token expired and refresh failed: ${getSafeGoogleErrorMessage(refreshErr, 'Please reconnect Gmail.')}`
      )
    }
  }

  const gmail = gmailFactory
    ? gmailFactory(oauth2Client)
    : google.gmail({ version: 'v1', auth: oauth2Client })

  // Strictly read-only Gmail client (no send, reply, forward, or delete methods)
  return {
    async listHistoricalMessages({
      dateFrom = DEFAULT_HISTORICAL_FROM,
      dateTo = DEFAULT_HISTORICAL_TO,
      pageToken = null,
      pageSize = DEFAULT_IMPORT_PAGE_SIZE,
    } = {}) {
      const q = buildGmailDateQuery(dateFrom, dateTo)
      const effectivePageSize = Math.min(50, Math.max(1, Number(pageSize || DEFAULT_IMPORT_PAGE_SIZE)))
      const listResp = await callWithGmailRetry(
        () =>
          gmail.users.messages.list({
            userId: 'me',
            q,
            pageToken: pageToken || undefined,
            maxResults: effectivePageSize,
            includeSpamTrash: false,
          }),
        { baseDelayMs: retryDelayMs }
      )

      const stubs = listResp?.data?.messages || []
      const hydrated = await mapWithConcurrency(stubs, 5, async (stub) => {
        const msgResp = await callWithGmailRetry(
          () =>
            gmail.users.messages.get({
              userId: 'me',
              id: stub.id,
              format: 'full',
            }),
          { baseDelayMs: retryDelayMs }
        )
        const msgData = msgResp?.data
        if (!msgData?.id) return null

        const headers = msgData.payload?.headers || []
        const getHeader = (name) => {
          const h = headers.find((item) => String(item.name || '').toLowerCase() === name.toLowerCase())
          return h?.value || ''
        }

        const fromParsed = parseEmailAddressList(getHeader('From'))[0] || { name: null, email: '' }
        const toEmails = parseEmailAddressList(getHeader('To')).map((p) => p.email)
        const ccEmails = parseEmailAddressList(getHeader('Cc')).map((p) => p.email)
        const bccEmails = parseEmailAddressList(getHeader('Bcc')).map((p) => p.email)
        const labelIds = msgData.labelIds || []

        const { bodyText, bodyHtml, attachments } = extractGmailMimeContent(msgData.payload)
        const normalizedText = bodyText || msgData.snippet || ''
        const sentAt = msgData.internalDate
          ? new Date(Number(msgData.internalDate)).toISOString()
          : (getHeader('Date') ? new Date(getHeader('Date')).toISOString() : new Date().toISOString())

        return {
          gmail_message_id: msgData.id,
          gmail_thread_id: msgData.threadId || msgData.id,
          from_name: fromParsed.name,
          from_email: fromParsed.email,
          to_emails: toEmails,
          cc_emails: ccEmails,
          bcc_emails: bccEmails,
          subject: getHeader('Subject') || '(No subject)',
          snippet: msgData.snippet || '',
          body_text: normalizedText,
          body_html: bodyHtml,
          raw_size_bytes: Number(msgData.sizeEstimate || Buffer.byteLength(normalizedText, 'utf8')),
          is_unread: labelIds.includes('UNREAD'),
          is_starred: labelIds.includes('STARRED'),
          folder: labelIds.includes('SENT') ? 'Sent' : 'Inbox',
          sent_at: sentAt,
          attachments: attachments.map((att) => ({
            gmail_attachment_id: att.gmail_attachment_id,
            file_name: att.file_name,
            mime_type: att.mime_type,
            size_bytes: att.size_bytes,
            loadBuffer: async () => {
              if (att.inline_data) {
                return decodeBase64UrlToBuffer(att.inline_data)
              }
              if (!att.gmail_attachment_id) return Buffer.alloc(0)
              const attResp = await callWithGmailRetry(
                () =>
                  gmail.users.messages.attachments.get({
                    userId: 'me',
                    messageId: msgData.id,
                    id: att.gmail_attachment_id,
                  }),
                { baseDelayMs: retryDelayMs }
              )
              return decodeBase64UrlToBuffer(attResp?.data?.data)
            },
          })),
        }
      })

      return {
        messages: hydrated.filter(Boolean),
        nextPageToken: listResp?.data?.nextPageToken || null,
      }
    },
  }
}
