import { env, isSupabaseConfigured } from '../config/env.js'
import { getSupabaseAdmin } from '../config/supabase.js'
import { HttpError } from '../utils/errors.js'

function safeSupabaseHost(rawUrl) {
  try {
    return rawUrl ? new URL(String(rawUrl).trim()).host : null
  } catch {
    return null
  }
}

function classifyKeyFormat(key) {
  const val = String(key || '').trim()
  if (!val) return 'empty'
  if (val.startsWith('sb_secret_')) return 'sb_secret'
  if (val.startsWith('sb_publishable_')) return 'sb_publishable'
  if (val.startsWith('eyJ')) return 'jwt'
  return 'other'
}

function sanitizeAuthDiagnosticMessage(rawMessage) {
  if (!rawMessage) return null
  return String(rawMessage)
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/gi, '[REDACTED_KEY]')
    .slice(0, 300)
}

function buildSafeAuthDiagnostics({ error, data, token }) {
  return {
    status: error?.status ?? null,
    code: error?.code ?? null,
    name: error?.name ?? null,
    message: sanitizeAuthDiagnosticMessage(error?.message),
    hasUser: Boolean(data?.user),
    tokenSegmentCount: token ? token.split('.').length : 0,
    supabaseHost: safeSupabaseHost(env.supabaseUrl),
    serviceKeyType: classifyKeyFormat(env.supabaseServiceRoleKey),
  }
}

function computeInitials(name, email) {
  const source = (name || email || 'U').trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}

export function createAuthMiddleware({ getDb, getAuthDb, verifyToken, getAdminClient } = {}) {
  const requireAuth = async (req, res, next) => {
    try {
      const authHeader = req.headers.authorization || ''
      const match = authHeader.match(/^Bearer\s+(.+)$/i)
      if (!match) {
        return next(new HttpError(401, 'Authentication required. Missing Bearer token.'))
      }
      const token = match[1].trim()

      let authUser = null
      if (verifyToken) {
        authUser = await verifyToken(token)
      } else {
        if (!getAdminClient && !isSupabaseConfigured()) {
          return next(new HttpError(503, 'Supabase is not configured on the server.'))
        }
        const admin = getAdminClient ? getAdminClient() : getSupabaseAdmin()
        const { data, error } = await admin.auth.getUser(token)
        if (error || !data?.user) {
          console.error(
            '[auth.requireAuth] Supabase getUser validation failed:',
            buildSafeAuthDiagnostics({ error, data, token })
          )
          return next(new HttpError(401, 'Invalid or expired authentication session.'))
        }
        authUser = data.user
      }

      if (!authUser) {
        return next(new HttpError(401, 'Invalid or expired authentication session.'))
      }

      const db = getAuthDb ? getAuthDb() : (getDb ? getDb(token) : getSupabaseAdmin())
      let { data: profile, error: profileError } = await db
        .from('users')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle()

      if (profileError) {
        return next(new HttpError(500, 'Failed to load user profile.'))
      }

      if (!profile) {
        const fullName =
          authUser.user_metadata?.full_name ||
          authUser.email?.split('@')[0] ||
          'Team Member'
        const { data: created, error: createError } = await db
          .from('users')
          .insert({
            id: authUser.id,
            email: (authUser.email || '').toLowerCase(),
            full_name: fullName,
            role: 'employee',
            avatar_initials: computeInitials(fullName, authUser.email),
            is_active: false,
          })
          .select('*')
          .single()
        if (createError) {
          return next(new HttpError(500, 'Unable to provision user profile.'))
        }
        profile = created
      }

      if (!profile.is_active) {
        return next(new HttpError(403, 'Your account is pending activation or has been deactivated.'))
      }

      if (profile.must_change_password === true) {
        const reqPath = `${req.baseUrl || ''}${req.path || ''}`
        const allowedPendingSetupPaths = new Set([
          '/api/auth/me',
          '/api/auth/change-password',
          '/api/auth/complete-setup',
          '/auth/me',
          '/auth/change-password',
          '/auth/complete-setup',
          '/me',
        ])
        if (!allowedPendingSetupPaths.has(reqPath)) {
          return next(
            new HttpError(403, 'First-login password setup is required before accessing workspace resources.', {
              code: 'PASSWORD_CHANGE_REQUIRED',
            })
          )
        }
      }

      req.user = profile
      req.accessToken = token
      return next()
    } catch (err) {
      return next(err)
    }
  }

  const requireAdmin = (req, res, next) => {
    if (!req.user || !req.user.is_active) {
      return next(new HttpError(401, 'Authentication required.'))
    }
    if (req.user.role !== 'admin') {
      return next(new HttpError(403, 'Administrator access required.'))
    }
    return next()
  }

  return { requireAuth, requireAdmin }
}
