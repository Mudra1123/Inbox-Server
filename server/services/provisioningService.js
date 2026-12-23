import crypto from 'node:crypto'
import { env } from '../config/env.js'
import { HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { provisionInternalMailbox } from './mailServerService.js'

const IP_WINDOW_MS = 15 * 60 * 1000
const MAX_IP_ATTEMPTS = 20
const MAX_IDENTIFIER_FAILURES = 5
const LOCKOUT_MS = 15 * 60 * 1000
const STALE_CLAIM_MS = 30 * 1000

const inMemoryAuthLimits = new Map()
let loggedMissing014RateLimitWarn = false

export function isMissingMigration014Error(error) {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '')
  return (
    code === 'PGRST202' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    code === '42703' ||
    code === '42883' ||
    code === '42P01' ||
    /could not find the (table|function|column)|does not exist|schema cache/i.test(msg)
  )
}

export function hashOpaqueToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex')
}

export function buildSetupTokenHashForRecord(rawToken) {
  return hashOpaqueToken(rawToken)
}

function identifierBucketKey(identifier) {
  const idHash = crypto
    .createHash('sha256')
    .update(String(identifier || '').trim().toLowerCase())
    .digest('hex')
    .slice(0, 24)
  return `auth_id:${idHash}`
}

function ipBucketKey(ip) {
  return `auth_ip:${ip}`
}

function pruneMemoryBuckets(now) {
  if (inMemoryAuthLimits.size <= 2000) return
  for (const [k, entry] of inMemoryAuthLimits.entries()) {
    const expiredWindow = now - entry.windowStartedAt >= IP_WINDOW_MS
    const unlocked = !entry.lockedUntil || entry.lockedUntil <= now
    if (expiredWindow && unlocked) {
      inMemoryAuthLimits.delete(k)
    }
  }
}

export async function checkAuthRateLimit(sysDb, { identifier, ip }) {
  const now = Date.now()
  pruneMemoryBuckets(now)
  const ipKey = ipBucketKey(ip)
  const idKey = identifierBucketKey(identifier, ip)

  const ipMem = inMemoryAuthLimits.get(ipKey)
  if (ipMem && now - ipMem.windowStartedAt < IP_WINDOW_MS && ipMem.count >= MAX_IP_ATTEMPTS) {
    const retryAfter = Math.max(1, Math.ceil((ipMem.windowStartedAt + IP_WINDOW_MS - now) / 1000))
    return { allowed: false, retryAfterSeconds: retryAfter }
  }

  const idMem = inMemoryAuthLimits.get(idKey)
  if (idMem?.lockedUntil && idMem.lockedUntil > now) {
    const retryAfter = Math.max(1, Math.ceil((idMem.lockedUntil - now) / 1000))
    return { allowed: false, retryAfterSeconds: retryAfter }
  }

  if (sysDb && typeof sysDb.rpc === 'function') {
    const { data, error } = await sysDb.rpc('check_auth_rate_limit', {
      p_ip_bucket_key: ipKey,
      p_id_bucket_key: idKey,
      p_max_ip_requests: MAX_IP_ATTEMPTS,
      p_window_seconds: Math.floor(IP_WINDOW_MS / 1000),
    })
    if (!error && data) {
      if (data.allowed === false) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Number(data.retry_after_seconds || 60)) }
      }
      return { allowed: true, retryAfterSeconds: 0 }
    }
    if (error && !isMissingMigration014Error(error)) {
      console.error('[authRateLimit] RPC check_auth_rate_limit failed:', {
        code: error.code || null,
        message: error.message || null,
      })
    } else if (error && process.env.VERCEL && !loggedMissing014RateLimitWarn) {
      loggedMissing014RateLimitWarn = true
      console.warn('[authRateLimit] check_auth_rate_limit RPC unavailable (pre-Migration 014); falling back to process-local rate limits.')
    }
  }

  if (!ipMem || now - ipMem.windowStartedAt >= IP_WINDOW_MS) {
    inMemoryAuthLimits.set(ipKey, { windowStartedAt: now, count: 1, lockedUntil: 0 })
  } else {
    ipMem.count += 1
  }
  return { allowed: true, retryAfterSeconds: 0 }
}

export async function recordAuthFailure(sysDb, { identifier, ip }) {
  const now = Date.now()
  const idKey = identifierBucketKey(identifier, ip)
  const existing = inMemoryAuthLimits.get(idKey)
  if (!existing || now - existing.windowStartedAt >= IP_WINDOW_MS) {
    inMemoryAuthLimits.set(idKey, { windowStartedAt: now, count: 1, lockedUntil: 0 })
  } else {
    existing.count += 1
    if (existing.count >= MAX_IDENTIFIER_FAILURES) {
      existing.lockedUntil = now + LOCKOUT_MS
    }
  }

  if (sysDb && typeof sysDb.rpc === 'function') {
    const { error } = await sysDb.rpc('record_auth_failure', {
      p_bucket_key: idKey,
      p_max_failures: MAX_IDENTIFIER_FAILURES,
      p_window_seconds: Math.floor(IP_WINDOW_MS / 1000),
      p_lockout_seconds: Math.floor(LOCKOUT_MS / 1000),
    })
    if (error && !isMissingMigration014Error(error)) {
      console.error('[authRateLimit] RPC record_auth_failure failed:', {
        code: error.code || null,
        message: error.message || null,
      })
    }
  }
}

export async function clearAuthFailures(sysDb, { identifier, ip }) {
  const idKey = identifierBucketKey(identifier, ip)
  inMemoryAuthLimits.delete(idKey)

  if (sysDb && typeof sysDb.rpc === 'function') {
    const { error } = await sysDb.rpc('clear_auth_failures', {
      p_bucket_key: idKey,
    })
    if (error && !isMissingMigration014Error(error)) {
      console.error('[authRateLimit] RPC clear_auth_failures failed:', {
        code: error.code || null,
        message: error.message || null,
      })
    }
  }
}

/**
 * Reset in-memory auth rate limits (for isolated unit tests only).
 */
export function resetInMemoryAuthRateLimits() {
  inMemoryAuthLimits.clear()
}

export async function resolveUserByLoginIdentifier(sysDb, rawIdentifier) {
  const normalized = String(rawIdentifier || '').trim().toLowerCase()
  if (!normalized) return { user: null, portalIdUnsupported: false }

  if (normalized.includes('@')) {
    const { data, error } = await sysDb
      .from('users')
      .select('*')
      .eq('email', normalized)
      .maybeSingle()
    if (error) throw mapSupabaseError(error, 'Failed to resolve authentication account')
    return { user: data || null, portalIdUnsupported: false }
  }

  const { data, error } = await sysDb
    .from('users')
    .select('*')
    .eq('portal_id', normalized)
    .maybeSingle()

  if (error) {
    if (isMissingMigration014Error(error)) {
      return { user: null, portalIdUnsupported: true }
    }
    throw mapSupabaseError(error, 'Failed to resolve authentication account')
  }
  return { user: data || null, portalIdUnsupported: false }
}

export async function authenticateWithIdentifier({
  sysDb,
  publicAuth,
  identifier,
  password,
  ip,
}) {
  const normalizedId = String(identifier || '').trim().toLowerCase()
  const rateCheck = await checkAuthRateLimit(sysDb, { identifier: normalizedId, ip })
  if (!rateCheck.allowed) {
    throw new HttpError(
      429,
      'Too many login attempts. Please wait and try again later.',
      { retry_after_seconds: rateCheck.retryAfterSeconds }
    )
  }

  if (!publicAuth || typeof publicAuth.signInWithPassword !== 'function') {
    throw new HttpError(503, 'Authentication service is unavailable.')
  }

  const { user: profile, portalIdUnsupported } = await resolveUserByLoginIdentifier(sysDb, normalizedId)
  if (portalIdUnsupported) {
    throw new HttpError(
      503,
      'Portal ID login requires database Migration 014. Existing users may sign in with their email address until Migration 014 is approved.'
    )
  }

  if (!profile) {
    await recordAuthFailure(sysDb, { identifier: normalizedId, ip })
    await logActivity(sysDb, {
      actor: null,
      action: 'auth.login_failed',
      entityType: 'auth',
      summary: 'Rejected workspace login for unrecognized identifier',
      metadata: { reason: 'invalid_credentials' },
    })
    throw new HttpError(401, 'Invalid login credentials')
  }

  // Verify credentials BEFORE checking account status or setup-window expiry so
  // unauthenticated callers cannot enumerate inactive or expired accounts.
  const { data: authData, error: signInError } = await publicAuth.signInWithPassword({
    email: String(profile.email || '').toLowerCase(),
    password,
  })

  if (signInError || !authData?.session?.access_token) {
    await recordAuthFailure(sysDb, { identifier: normalizedId, ip })
    await logActivity(sysDb, {
      actor: { id: profile.id, email: profile.email },
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: profile.id,
      summary: `Failed login attempt for ${profile.full_name || profile.email}`,
      metadata: { reason: 'invalid_credentials' },
    })
    throw new HttpError(401, 'Invalid login credentials')
  }

  if (!profile.is_active) {
    await recordAuthFailure(sysDb, { identifier: normalizedId, ip })
    throw new HttpError(403, 'Your account is pending activation or has been deactivated.')
  }

  if (profile.must_change_password && profile.temp_password_expires_at) {
    const exp = new Date(profile.temp_password_expires_at).getTime()
    if (Number.isFinite(exp) && exp < Date.now()) {
      throw new HttpError(
        403,
        'Your initial setup window has expired. Ask your administrator to reissue your setup link.'
      )
    }
  }

  await clearAuthFailures(sysDb, { identifier: normalizedId, ip })

  // Record last_login_at best-effort when Migration 014 column exists (PostgREST builder lacks .catch)
  if (Object.prototype.hasOwnProperty.call(profile, 'last_login_at')) {
    try {
      await sysDb
        .from('users')
        .update({ last_login_at: new Date().toISOString() })
        .eq('id', profile.id)
    } catch {
      // Non-fatal metadata update failure
    }
  }

  await logActivity(sysDb, {
    actor: { id: profile.id, email: profile.email },
    action: 'auth.login_success',
    entityType: 'user',
    entityId: profile.id,
    summary: `Signed in via ${normalizedId.includes('@') ? 'email' : 'portal_id'}`,
  })

  return {
    session: authData.session,
    user: sanitizeSafeUserForSelf(profile),
    requires_password_change: Boolean(profile.must_change_password),
  }
}

export function sanitizeSafeUserForSelf(user) {
  if (!user) return null
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role: user.role,
    job_title: user.job_title ?? null,
    avatar_initials: user.avatar_initials ?? null,
    is_active: Boolean(user.is_active),
    portal_id: user.portal_id ?? null,
    personal_email: user.personal_email ?? null,
    must_change_password: Boolean(user.must_change_password),
    created_at: user.created_at ?? null,
  }
}

export function sanitizeDirectoryUser(user, { isAdmin = false, deliveryByUserId = null } = {}) {
  const base = {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role: user.role,
    job_title: user.job_title ?? null,
    avatar_initials: user.avatar_initials ?? null,
    is_active: Boolean(user.is_active),
    created_at: user.created_at ?? null,
  }
  if (!isAdmin) return base

  const delivery = deliveryByUserId?.get?.(user.id) || null
  return {
    ...base,
    portal_id: user.portal_id ?? null,
    personal_email: user.personal_email ?? null,
    must_change_password: Boolean(user.must_change_password),
    last_login_at: user.last_login_at ?? null,
    onboarding_delivery: delivery
      ? {
          id: delivery.id,
          status: delivery.status,
          provider: delivery.provider,
          delivery_type: delivery.delivery_type,
          recipient_personal_email: delivery.recipient_personal_email,
          expires_at: delivery.expires_at,
          sent_at: delivery.sent_at,
          error_message: delivery.error_message || null,
          created_at: delivery.created_at,
        }
      : null,
  }
}

/**
 * Record credential delivery metadata without ever persisting or returning raw setup tokens or passwords.
 * External sending remains strictly disabled while `env.externalEmailSendingEnabled === false`.
 */
export async function recordAdminProvisioningDelivery(
  sysDb,
  adminUser,
  { targetUser, deliveryType = 'welcome_setup_link' }
) {
  if (!targetUser?.personal_email) {
    return {
      status: 'not_requested',
      external_sending_enabled: env.externalEmailSendingEnabled,
      migration_pending: false,
    }
  }

  const now = new Date()
  const expiresAt = new Date(now.getTime() + env.authSetupTokenTtlHours * 3600 * 1000).toISOString()

  // Mark prior unconsumed setup tokens as superseded so old links cannot be replayed
  const { error: supErr } = await sysDb
    .from('employee_credential_deliveries')
    .update({
      status: 'superseded',
      superseded_at: now.toISOString(),
    })
    .eq('user_id', targetUser.id)
    .is('consumed_at', null)
    .in('status', ['pending_approval', 'queued', 'sent', 'failed'])

  if (supErr && isMissingMigration014Error(supErr)) {
    return {
      status: 'pending_migration_014',
      external_sending_enabled: env.externalEmailSendingEnabled,
      migration_pending: true,
      message: 'Onboarding delivery tracking requires database Migration 014 and external email provider approval.',
    }
  }
  if (supErr) throw mapSupabaseError(supErr, 'Failed to supersede prior setup invitations')

  // Generate an internal CSPRNG token; persist ONLY its SHA-256 hash when external sending is active
  const rawToken = env.externalEmailSendingEnabled ? crypto.randomBytes(32).toString('hex') : null
  const tokenHash = rawToken ? hashOpaqueToken(rawToken) : null

  const { data: deliveryRow, error: insErr } = await sysDb
    .from('employee_credential_deliveries')
    .insert({
      user_id: targetUser.id,
      recipient_personal_email: targetUser.personal_email,
      portal_id: targetUser.portal_id || null,
      portal_url: env.portalPublicUrl,
      delivery_type: deliveryType,
      provider: env.externalEmailSendingEnabled ? 'pending_provider' : 'disabled',
      status: 'pending_approval',
      token_hash: tokenHash,
      expires_at: expiresAt,
      created_by: adminUser.id,
    })
    .select('id, user_id, recipient_personal_email, portal_id, portal_url, delivery_type, provider, status, expires_at, created_at')
    .single()

  if (insErr) {
    if (isMissingMigration014Error(insErr)) {
      return {
        status: 'pending_migration_014',
        external_sending_enabled: env.externalEmailSendingEnabled,
        migration_pending: true,
      }
    }
    throw mapSupabaseError(insErr, 'Failed to record onboarding delivery metadata')
  }

  await logActivity(sysDb, {
    actor: adminUser,
    action: 'user.welcome_delivery_recorded',
    entityType: 'user',
    entityId: targetUser.id,
    summary: `Recorded onboarding setup state (${deliveryRow.status}) for ${targetUser.full_name}`,
    metadata: {
      delivery_id: deliveryRow.id,
      status: deliveryRow.status,
      provider: deliveryRow.provider,
    },
  })

  return {
    id: deliveryRow.id,
    user_id: deliveryRow.user_id,
    recipient_personal_email: deliveryRow.recipient_personal_email,
    portal_id: deliveryRow.portal_id,
    portal_url: deliveryRow.portal_url,
    delivery_type: deliveryRow.delivery_type,
    provider: deliveryRow.provider,
    status: deliveryRow.status,
    expires_at: deliveryRow.expires_at,
    created_at: deliveryRow.created_at,
    external_sending_enabled: env.externalEmailSendingEnabled,
    migration_pending: false,
  }
}

/**
 * 2-phase single-use token completion:
 * 1) Atomically claims delivery row with `processing_started_at` (never burns token early)
 * 2) Calls `adminAuth.updateUserById(userId, { password })`
 * 3) Clears processing claim if Auth fails; commits `consumed_at` + clears `must_change_password` on success.
 */
export async function completePasswordSetupWithToken({
  sysDb,
  adminAuth,
  rawToken,
  newPassword,
  ip,
}) {
  const tokenHash = hashOpaqueToken(rawToken)
  const setupRateIdentifier = `setup:${tokenHash.slice(0, 16)}`
  const rateCheck = await checkAuthRateLimit(sysDb, { identifier: setupRateIdentifier, ip })
  if (!rateCheck.allowed) {
    throw new HttpError(429, 'Too many setup attempts. Please wait and try again later.', {
      retry_after_seconds: rateCheck.retryAfterSeconds,
    })
  }

  if (!adminAuth || typeof adminAuth.updateUserById !== 'function') {
    throw new HttpError(503, 'Supabase Auth Admin API is unavailable.')
  }

  const { data: delivery, error: findErr } = await sysDb
    .from('employee_credential_deliveries')
    .select('id, user_id, expires_at, consumed_at, superseded_at, processing_started_at, status')
    .eq('token_hash', tokenHash)
    .maybeSingle()

  if (findErr) {
    if (isMissingMigration014Error(findErr)) {
      throw new HttpError(
        503,
        'Single-use setup links require database Migration 014. Contact your administrator.'
      )
    }
    throw mapSupabaseError(findErr, 'Failed to verify setup token')
  }

  if (!delivery || delivery.consumed_at || delivery.superseded_at) {
    await recordAuthFailure(sysDb, { identifier: setupRateIdentifier, ip })
    throw new HttpError(400, 'This password setup link is invalid or has already been used.')
  }

  const expiresMs = new Date(delivery.expires_at).getTime()
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    throw new HttpError(400, 'This password setup link has expired. Ask your administrator to send a new link.')
  }

  const claimTs = new Date().toISOString()
  const staleCutoff = new Date(Date.now() - STALE_CLAIM_MS).toISOString()
  const { data: claimed, error: claimErr } = await sysDb
    .from('employee_credential_deliveries')
    .update({ processing_started_at: claimTs })
    .eq('id', delivery.id)
    .is('consumed_at', null)
    .is('superseded_at', null)
    .or(`processing_started_at.is.null,processing_started_at.lt.${staleCutoff}`)
    .select('id, user_id')
    .maybeSingle()

  if (claimErr) throw mapSupabaseError(claimErr, 'Failed to lock setup token for completion')
  if (!claimed) {
    throw new HttpError(409, 'Password setup is already in progress or this link was just used.')
  }

  const releaseClaim = async () => {
    try {
      await sysDb
        .from('employee_credential_deliveries')
        .update({ processing_started_at: null })
        .eq('id', delivery.id)
        .is('consumed_at', null)
    } catch {
      // Non-fatal fallback; stale processing locks expire automatically after 5 minutes
    }
  }

  try {
    const { data: userRow, error: userErr } = await sysDb
      .from('users')
      .select('id, email, full_name, is_active, role')
      .eq('id', delivery.user_id)
      .maybeSingle()

    if (userErr) throw mapSupabaseError(userErr, 'Failed to verify user account')
    if (!userRow || !userRow.is_active) {
      await releaseClaim()
      throw new HttpError(403, 'Your account is inactive or deactivated. Contact your administrator.')
    }

    const { error: authErr } = await adminAuth.updateUserById(userRow.id, { password: newPassword })
    if (authErr) {
      await releaseClaim()
      throw new HttpError(502, authErr.message || 'Failed to update authentication password. Please retry.')
    }

    const completedAt = new Date().toISOString()
    await sysDb
      .from('employee_credential_deliveries')
      .update({
        consumed_at: completedAt,
        processing_started_at: null,
        status: 'consumed',
      })
      .eq('id', delivery.id)

    await sysDb
      .from('users')
      .update({
        must_change_password: false,
        temp_password_expires_at: null,
        password_changed_at: completedAt,
      })
      .eq('id', userRow.id)

    await logActivity(sysDb, {
      actor: { id: userRow.id, email: userRow.email },
      action: 'user.password_setup_completed',
      entityType: 'user',
      entityId: userRow.id,
      summary: `${userRow.full_name} completed single-use password setup`,
    })

    await clearAuthFailures(sysDb, { identifier: setupRateIdentifier, ip })

    return { completed: true, email: userRow.email }
  } catch (err) {
    await releaseClaim()
    throw err
  }
}

export async function provisionMailboxForNewEmployee(sysDb, adminUser, { targetUser, localPart }) {
  try {
    return await provisionInternalMailbox(sysDb, adminUser, {
      user_id: targetUser.id,
      local_part: localPart,
      display_name: targetUser.full_name,
      account_type: targetUser.role === 'admin' ? 'admin' : 'employee',
    })
  } catch (err) {
    if (isMissingMigration014Error(err)) {
      return null
    }
    throw err
  }
}
