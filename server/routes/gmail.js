import express from 'express'
import { env, isGoogleOAuthConfigured } from '../config/env.js'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import {
  buildGoogleOAuthUrl,
  createGoogleOAuthExchange,
  createLiveGmailClient,
  createOAuthStateManager,
  DEFAULT_HISTORICAL_FROM,
  DEFAULT_HISTORICAL_TO,
  getGmailConnectionStatus,
  GMAIL_READONLY_SCOPE,
  ingestEmailMessageWithQuota,
  resetStaleGmailSyncLock,
  runHistoricalGmailImport,
  saveGmailOAuthTokens,
} from '../services/gmailService.js'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function wantsHtmlResponse(req) {
  return Boolean(req.headers.accept && String(req.headers.accept).includes('text/html'))
}

function resolveFrontendRedirectBase(req) {
  const allowedOrigins = String(env.corsOrigin || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter((o) => o.startsWith('http://') || o.startsWith('https://'))

  const fwdProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim()
  const fwdHost = String(req.headers['x-forwarded-host'] || req.get?.('host') || '').split(',')[0].trim()
  const requestOrigin = fwdHost ? `${fwdProto}://${fwdHost}` : ''

  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    return requestOrigin
  }
  const nonLocalOrigin = allowedOrigins.find((o) => !o.includes('localhost') && !o.includes('127.0.0.1'))
  if (requestOrigin && requestOrigin.startsWith('https://') && nonLocalOrigin) {
    return nonLocalOrigin
  }
  if (allowedOrigins.length > 0) {
    return allowedOrigins[0]
  }
  return ''
}

function mapOAuthCallbackErrorReason(err) {
  const msg = String(err?.message || '').toLowerCase()
  if (msg.includes('denied') || msg.includes('access_denied')) return 'oauth_denied'
  if (msg.includes('missing authorization code')) return 'oauth_missing_code'
  if (msg.includes('expired')) return 'oauth_expired'
  if (msg.includes('state')) return 'oauth_state_invalid'
  if (msg.includes('inactive') || msg.includes('no longer exists') || msg.includes('company user')) {
    return 'oauth_user_rejected'
  }
  if (msg.includes('not configured')) return 'oauth_not_configured'
  return 'oauth_exchange_failed'
}

export function createGmailRouter({
  getDb,
  getSystemDb,
  getStorage,
  requireAuth,
  requireAdmin,
  oauthConfigured,
  oauthExchange,
  gmailClientFactory,
  stateManager: externalStateManager,
  quotaBytes,
  includeProjectDocs,
} = {}) {
  const router = express.Router()
  const adminOnly = requireAdmin || ((req, res, next) => {
    if (req.user?.role !== 'admin') return next(new HttpError(403, 'Administrator access required.'))
    return next()
  })
  const resolveSystemDb = () => (getSystemDb ? getSystemDb() : getDb())
  const stateManager =
    externalStateManager ||
    createOAuthStateManager({
      getDb: resolveSystemDb,
      requirePersistentStore: true,
    })
  const resolveOAuthExchange = oauthExchange || createGoogleOAuthExchange()
  const resolveGmailClientFactory = gmailClientFactory || ((systemDb) => createLiveGmailClient(systemDb))

  const isOAuthReady = () =>
    oauthConfigured !== undefined ? Boolean(oauthConfigured) : isGoogleOAuthConfigured()

  router.get('/gmail/status', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const status = await getGmailConnectionStatus(db, {
      oauthConfigured: isOAuthReady(),
      quotaBytes,
      includeProjectDocs,
    })
    res.json(status)
  }))

  router.post('/gmail/oauth/start', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    if (req.user?.role !== 'admin') {
      throw new HttpError(403, 'Only administrators can connect Gmail.')
    }
    if (!isOAuthReady()) {
      throw new HttpError(
        400,
        'Google OAuth credentials are not configured yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI in .env before connecting Gmail.'
      )
    }

    const state = await stateManager.issueState(req.user.id)
    const authUrl = buildGoogleOAuthUrl({
      clientId: env.googleClientId || req.body?.client_id_override,
      redirectUri: env.googleRedirectUri,
      state,
      loginHint: env.gmailAccountEmail || undefined,
    })

    const db = getDb(req.accessToken)
    await logActivity(db, {
      actor: req.user,
      action: 'gmail.oauth_initiated',
      entityType: 'gmail_connection',
      summary: 'Administrator initiated read-only Google Gmail OAuth authorization',
      metadata: { scope: GMAIL_READONLY_SCOPE },
    })

    res.json({
      auth_url: authUrl,
      state,
      scope: GMAIL_READONLY_SCOPE,
    })
  }))

  router.get('/gmail/oauth/callback', asyncHandler(async (req, res) => {
    try {
      const { code, state, error: oauthErr } = req.query
      if (oauthErr) {
        throw new HttpError(400, `Google authorization was denied or failed: ${String(oauthErr)}`)
      }
      if (!code) {
        throw new HttpError(400, 'Missing authorization code from Google OAuth callback.')
      }

      const verifiedState = await stateManager.verifyState(String(state || ''))
      const db = resolveSystemDb()

      const { data: activeUser, error: userErr } = await db
        .from('users')
        .select('id, email, role, is_active')
        .eq('id', verifiedState.userId)
        .maybeSingle()

      if (userErr || !activeUser) {
        throw new HttpError(403, 'OAuth user record no longer exists.')
      }
      if (!activeUser.is_active) {
        throw new HttpError(403, 'OAuth callback rejected: user account is inactive.')
      }
      if (activeUser.role !== 'admin') {
        throw new HttpError(403, 'OAuth callback rejected: administrator access required.')
      }

      if (!isOAuthReady() && !oauthExchange) {
        throw new HttpError(400, 'Google OAuth credentials are not configured on the server.')
      }

      const tokens = await resolveOAuthExchange({
        code: String(code),
        redirectUri: env.googleRedirectUri,
      })

      const conn = await saveGmailOAuthTokens(db, {
        userId: verifiedState.userId,
        gmailAccountEmail: tokens.email || env.gmailAccountEmail,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: tokens.expires_at,
      })

      await logActivity(db, {
        actor: { id: verifiedState.userId, email: tokens.email || activeUser.email || null },
        action: 'gmail.connected',
        entityType: 'gmail_connection',
        entityId: conn.id,
        summary: `Connected read-only Gmail account ${conn.gmail_account_email || ''}`.trim(),
        metadata: { scope: GMAIL_READONLY_SCOPE },
      })

      if (wantsHtmlResponse(req)) {
        const base = resolveFrontendRedirectBase(req)
        return res.redirect(302, `${base}/?gmail=connected`)
      }

      res.json({
        connected: true,
        status: conn.status,
        gmail_account_email: conn.gmail_account_email,
        scope: conn.scope,
      })
    } catch (err) {
      if (wantsHtmlResponse(req)) {
        const base = resolveFrontendRedirectBase(req)
        const safeReason = mapOAuthCallbackErrorReason(err)
        return res.redirect(302, `${base}/?gmail=error&gmail_reason=${encodeURIComponent(safeReason)}`)
      }
      throw err
    }
  }))

  router.post('/gmail/disconnect', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    if (req.user?.role !== 'admin') {
      throw new HttpError(403, 'Only administrators can disconnect Gmail.')
    }

    const userDb = getDb(req.accessToken)
    const rawRequestedId = req.body?.connection_id
    const requestedId = rawRequestedId !== undefined && rawRequestedId !== null && String(rawRequestedId).trim() !== ''
      ? String(rawRequestedId).trim()
      : null
    if (requestedId && !UUID_RE.test(requestedId)) {
      throw new HttpError(400, 'Invalid Gmail connection_id format.')
    }

    // Look up only non-secret fields through the user-scoped RLS client so a user
    // can never discover or target another user's unauthorized connection via service_role.
    let lookupQuery = userDb
      .from('gmail_connections')
      .select('id, gmail_account_email, status, connected_by')

    if (requestedId) {
      lookupQuery = lookupQuery.eq('id', requestedId)
    } else {
      lookupQuery = lookupQuery.order('created_at', { ascending: false }).limit(1)
    }

    const { data: existing, error: lookupError } = await lookupQuery.maybeSingle()
    if (lookupError) throw mapSupabaseError(lookupError, 'Failed to verify Gmail connection access')

    if (requestedId && !existing?.id) {
      throw new HttpError(403, 'Not authorized to disconnect the requested Gmail connection.')
    }

    if (existing?.id) {
      // Migration 009 restricts gmail_connections mutations to service_role; update only
      // the exact connection ID already verified via the user-scoped client above.
      const systemDb = resolveSystemDb()
      const { error } = await systemDb
        .from('gmail_connections')
        .update({
          status: 'Not Connected',
          encrypted_access_token: null,
          encrypted_refresh_token: null,
          token_expires_at: null,
          last_error: null,
        })
        .eq('id', existing.id)
      if (error) throw mapSupabaseError(error, 'Failed to disconnect Gmail')
    }

    await logActivity(userDb, {
      actor: req.user,
      action: 'gmail.disconnected',
      entityType: 'gmail_connection',
      entityId: existing?.id || null,
      summary: 'Company user disconnected Gmail account (historical archive preserved)',
    })

    res.json({ status: 'Not Connected', connected: false })
  }))

  router.post('/gmail/import', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const dateFrom = String(req.body?.date_from || DEFAULT_HISTORICAL_FROM)
    const dateTo = String(req.body?.date_to || DEFAULT_HISTORICAL_TO)
    if (!DATE_RE.test(dateFrom) || !DATE_RE.test(dateTo) || dateFrom > dateTo) {
      throw new HttpError(400, 'Invalid import date range. Use YYYY-MM-DD with date_from <= date_to.')
    }

    const pageSize = req.body?.page_size !== undefined ? Math.min(50, Math.max(1, Number(req.body.page_size))) : undefined
    const maxPages = req.body?.max_pages !== undefined ? Math.min(10, Math.max(1, Number(req.body.max_pages))) : undefined
    const timeBudgetMs = req.body?.time_budget_ms !== undefined ? Math.min(30000, Math.max(500, Number(req.body.time_budget_ms))) : undefined
    const initialPageToken = req.body?.page_token ? String(req.body.page_token) : null

    const db = resolveSystemDb()
    const storage = getStorage ? getStorage() : db.storage
    const gmailClient = await resolveGmailClientFactory(db)

    const run = await runHistoricalGmailImport({
      db,
      storage,
      gmailClient,
      actor: req.user,
      dateFrom,
      dateTo,
      quotaBytes,
      includeProjectDocs,
      initialPageToken,
      ...(pageSize !== undefined ? { pageSize } : {}),
      ...(maxPages !== undefined ? { maxPages } : {}),
      ...(timeBudgetMs !== undefined ? { timeBudgetMs } : {}),
    })

    await logActivity(db, {
      actor: req.user,
      action: 'gmail.import_completed',
      entityType: 'email_sync_history',
      entityId: run.id,
      summary: `Imported ${run.messages_fetched - run.duplicates_skipped} emails (${run.duplicates_skipped} duplicates skipped) for ${dateFrom} to ${dateTo}${run.next_page_token ? ' (more pages remaining)' : ''}`,
    })

    res.status(201).json({ sync_run: run })
  }))

  router.post('/gmail/import/:id/retry', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const { data: prevRun, error } = await db
      .from('email_sync_history')
      .select('*')
      .eq('id', req.params.id)
      .single()

    if (error) throw mapSupabaseError(error, 'Sync run not found')
    const canResume = prevRun.status === 'failed' || (prevRun.status === 'completed' && Boolean(prevRun.next_page_token))
    if (!canResume) {
      throw new HttpError(400, 'Only failed or resumable paginated import runs can be retried.')
    }

    const storage = getStorage ? getStorage() : db.storage
    const gmailClient = await resolveGmailClientFactory(db)

    const run = await runHistoricalGmailImport({
      db,
      storage,
      gmailClient,
      actor: req.user,
      dateFrom: prevRun.date_from || DEFAULT_HISTORICAL_FROM,
      dateTo: prevRun.date_to || DEFAULT_HISTORICAL_TO,
      quotaBytes,
      includeProjectDocs,
      retryOfId: prevRun.id,
      initialPageToken: prevRun.next_page_token || null,
    })

    await logActivity(db, {
      actor: req.user,
      action: prevRun.status === 'failed' ? 'gmail.import_retried' : 'gmail.import_resumed',
      entityType: 'email_sync_history',
      entityId: run.id,
      summary: `Resumed import (${run.messages_fetched - run.duplicates_skipped} new emails stored${run.next_page_token ? '; more pages remaining' : ''})`,
    })

    res.status(201).json({ sync_run: run })
  }))

  // Admin-only stale sync lock reset (never resets an active non-stale Syncing import)
  router.post('/gmail/sync/reset', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const result = await resetStaleGmailSyncLock(db)
    if (result.reset) {
      await logActivity(db, {
        actor: req.user,
        action: 'gmail.sync_lock_reset',
        entityType: 'gmail_connections',
        entityId: result.connection?.id || null,
        summary: 'Administrator reset stalled Gmail sync lock to Connected',
      })
    }
    res.json(result)
  }))

  // Unified quota-enforced single-email ingestion endpoint (Admin/Sync pipeline)
  router.post('/gmail/ingest', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const msg = req.body?.message
    if (!msg?.gmail_message_id || !msg?.gmail_thread_id || !msg?.from_email) {
      throw new HttpError(400, 'gmail_message_id, gmail_thread_id, and from_email are required.')
    }

    const db = resolveSystemDb()
    const storage = getStorage ? getStorage() : db.storage
    const { data: activeConn } = await db
      .from('gmail_connections')
      .select('id, status, gmail_account_email, storage_quota_bytes')
      .in('status', ['Connected', 'Syncing', 'Error'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    // Obtain Gmail account email from active connection; use env fallback only if connection has none.
    // Never trust arbitrary user-supplied gmail_account_email in req.body.
    const gmailAccountEmail = activeConn?.gmail_account_email || env.gmailAccountEmail || ''
    const effectiveQuotaBytes = quotaBytes ?? activeConn?.storage_quota_bytes

    const result = await ingestEmailMessageWithQuota({
      db,
      storage,
      msg,
      gmailAccountEmail,
      quotaBytes: effectiveQuotaBytes,
      includeProjectDocs,
    })

    res.status(result.skippedDuplicate ? 200 : 201).json(result)
  }))

  return router
}
