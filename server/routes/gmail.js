import express from 'express'
import { env, isGoogleOAuthConfigured } from '../config/env.js'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import {
  buildGoogleOAuthUrl,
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

export function createGmailRouter({
  getDb,
  getSystemDb,
  getStorage,
  requireAuth,
  oauthConfigured,
  oauthExchange,
  gmailClientFactory,
  stateManager: externalStateManager,
  quotaBytes,
  includeProjectDocs,
} = {}) {
  const router = express.Router()
  const stateManager = externalStateManager || createOAuthStateManager()
  const resolveSystemDb = () => (getSystemDb ? getSystemDb() : getDb())

  const isOAuthReady = () =>
    oauthConfigured !== undefined ? Boolean(oauthConfigured) : isGoogleOAuthConfigured()

  router.get('/gmail/status', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const status = await getGmailConnectionStatus(db, {
      oauthConfigured: isOAuthReady(),
      quotaBytes,
      includeProjectDocs,
    })
    res.json(status)
  }))

  router.post('/gmail/oauth/start', requireAuth, asyncHandler(async (req, res) => {
    if (!isOAuthReady()) {
      throw new HttpError(
        400,
        'Google OAuth credentials are not configured yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI in .env before connecting Gmail.'
      )
    }

    const state = stateManager.issueState(req.user.id)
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
    const { code, state, error: oauthErr } = req.query
    if (oauthErr) {
      throw new HttpError(400, `Google authorization was denied or failed: ${String(oauthErr)}`)
    }
    if (!code) {
      throw new HttpError(400, 'Missing authorization code from Google OAuth callback.')
    }

    const verifiedState = stateManager.verifyState(String(state || ''))
    const db = resolveSystemDb()

    const { data: activeUser, error: userErr } = await db
      .from('users')
      .select('id, email, is_active')
      .eq('id', verifiedState.userId)
      .maybeSingle()

    if (userErr || !activeUser) {
      throw new HttpError(403, 'OAuth user record no longer exists.')
    }
    if (!activeUser.is_active) {
      throw new HttpError(403, 'OAuth callback rejected: user account is inactive.')
    }

    if (!isOAuthReady() && !oauthExchange) {
      throw new HttpError(400, 'Google OAuth credentials are not configured on the server.')
    }
    if (!oauthExchange) {
      throw new HttpError(
        503,
        'Live Google token exchange is held until your mentor configures credentials and connects the official Gmail account.'
      )
    }

    const tokens = await oauthExchange({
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
      actor: { id: verifiedState.userId, email: tokens.email || null },
      action: 'gmail.connected',
      entityType: 'gmail_connection',
      entityId: conn.id,
      summary: `Connected read-only Gmail account ${conn.gmail_account_email || ''}`.trim(),
      metadata: { scope: GMAIL_READONLY_SCOPE },
    })

    res.json({
      connected: true,
      status: conn.status,
      gmail_account_email: conn.gmail_account_email,
      scope: conn.scope,
    })
  }))

  router.post('/gmail/disconnect', requireAuth, asyncHandler(async (req, res) => {
    if (!['admin', 'employee'].includes(req.user?.role)) {
      throw new HttpError(403, 'Active company user access required to disconnect Gmail.')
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

  router.post('/gmail/import', requireAuth, asyncHandler(async (req, res) => {
    const dateFrom = String(req.body?.date_from || DEFAULT_HISTORICAL_FROM)
    const dateTo = String(req.body?.date_to || DEFAULT_HISTORICAL_TO)
    if (!DATE_RE.test(dateFrom) || !DATE_RE.test(dateTo) || dateFrom > dateTo) {
      throw new HttpError(400, 'Invalid import date range. Use YYYY-MM-DD with date_from <= date_to.')
    }

    const db = resolveSystemDb()
    const storage = getStorage ? getStorage() : db.storage
    const gmailClient = gmailClientFactory ? await gmailClientFactory(db) : null

    const run = await runHistoricalGmailImport({
      db,
      storage,
      gmailClient,
      actor: req.user,
      dateFrom,
      dateTo,
      quotaBytes,
      includeProjectDocs,
    })

    await logActivity(db, {
      actor: req.user,
      action: 'gmail.import_completed',
      entityType: 'email_sync_history',
      entityId: run.id,
      summary: `Imported ${run.messages_fetched - run.duplicates_skipped} emails (${run.duplicates_skipped} duplicates skipped) for ${dateFrom} to ${dateTo}`,
    })

    res.status(201).json({ sync_run: run })
  }))

  router.post('/gmail/import/:id/retry', requireAuth, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const { data: failedRun, error } = await db
      .from('email_sync_history')
      .select('*')
      .eq('id', req.params.id)
      .single()

    if (error) throw mapSupabaseError(error, 'Sync run not found')
    if (failedRun.status !== 'failed') {
      throw new HttpError(400, 'Only failed import runs can be retried.')
    }

    const storage = getStorage ? getStorage() : db.storage
    const gmailClient = gmailClientFactory ? await gmailClientFactory(db) : null

    const run = await runHistoricalGmailImport({
      db,
      storage,
      gmailClient,
      actor: req.user,
      dateFrom: failedRun.date_from || DEFAULT_HISTORICAL_FROM,
      dateTo: failedRun.date_to || DEFAULT_HISTORICAL_TO,
      quotaBytes,
      includeProjectDocs,
      retryOfId: failedRun.id,
      initialPageToken: failedRun.next_page_token || null,
    })

    res.status(201).json({ sync_run: run })
  }))

  // Admin-only stale sync lock reset (never resets an active non-stale Syncing import)
  router.post('/gmail/sync/reset', requireAuth, asyncHandler(async (req, res) => {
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
  router.post('/gmail/ingest', requireAuth, asyncHandler(async (req, res) => {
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
