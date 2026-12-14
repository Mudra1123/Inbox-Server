import { isSupabaseConfigured } from '../config/env.js'
import { getSupabaseAdmin } from '../config/supabase.js'
import { HttpError } from '../utils/errors.js'

function computeInitials(name, email) {
  const source = (name || email || 'U').trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}

export function createAuthMiddleware({ getDb, getAuthDb, verifyToken } = {}) {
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
        if (!isSupabaseConfigured()) {
          return next(new HttpError(503, 'Supabase is not configured on the server.'))
        }
        const admin = getSupabaseAdmin()
        const { data, error } = await admin.auth.getUser(token)
        if (error || !data?.user) {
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

      req.user = profile
      req.accessToken = token
      return next()
    } catch (err) {
      return next(err)
    }
  }

  return { requireAuth }
}
