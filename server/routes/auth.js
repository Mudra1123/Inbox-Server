import express from 'express'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { userCreateSchema, userUpdateSchema, validateBody } from '../utils/validation.js'

export function createAuthRouter({ getDb, getAdminAuth, requireAuth }) {
  const router = express.Router()

  router.get('/auth/me', requireAuth, asyncHandler(async (req, res) => {
    res.json({ user: req.user })
  }))

  router.get('/users', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { data, error } = await db
      .from('users')
      .select('id, email, full_name, role, job_title, avatar_initials, is_active, created_at')
      .order('full_name', { ascending: true })
    if (error) throw mapSupabaseError(error, 'Failed to fetch team members')
    res.json({ users: data || [] })
  }))

  router.post('/users', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(userCreateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const adminAuth = getAdminAuth ? getAdminAuth() : null
    if (!adminAuth) {
      throw new HttpError(503, 'Supabase Auth Admin API is unavailable.')
    }

    const { email, full_name, password, job_title } = parsed.data
    const { data: createdAuth, error: authErr } = await adminAuth.createUser({
      email: email.toLowerCase(),
      password,
      email_confirm: true,
      user_metadata: { full_name },
    })
    if (authErr) throw new HttpError(400, authErr.message || 'Failed to create auth user')

    const db = getDb(req.accessToken)
    const initials = full_name
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase()

    const { data: userRow, error: upsertErr } = await db
      .from('users')
      .upsert({
        id: createdAuth.user.id,
        email: email.toLowerCase(),
        full_name,
        role: 'employee',
        job_title: job_title || 'Team Member',
        avatar_initials: initials,
        is_active: true,
      })
      .select('*')
      .single()

    if (upsertErr) throw mapSupabaseError(upsertErr, 'Failed to save user profile')

    await logActivity(db, {
      actor: req.user,
      action: 'user.created',
      entityType: 'user',
      entityId: userRow.id,
      summary: `Created workspace user ${full_name} (${email})`,
    })

    res.status(201).json({ user: userRow })
  }))

  router.put('/users/:id', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(userUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const { data: targetUser, error: targetErr } = await db
      .from('users')
      .select('id, full_name, email, is_active')
      .eq('id', req.params.id)
      .single()
    if (targetErr) throw mapSupabaseError(targetErr, 'Team member not found')

    if (req.params.id === req.user.id && parsed.data.is_active === false) {
      throw new HttpError(403, 'You cannot deactivate your own active account.')
    }

    if (targetUser.is_active && parsed.data.is_active === false) {
      const { data: activeUsers, error: activeErr } = await db
        .from('users')
        .select('id')
        .eq('is_active', true)
      if (activeErr) throw mapSupabaseError(activeErr, 'Failed to verify active users')

      const remainingActive = (activeUsers || []).filter((u) => u.id !== targetUser.id)
      if (remainingActive.length === 0) {
        throw new HttpError(409, 'Cannot deactivate the last active workspace user.')
      }
    }

    const { data, error } = await db
      .from('users')
      .update(parsed.data)
      .eq('id', req.params.id)
      .select('*')
      .single()
    if (error) throw mapSupabaseError(error, 'Failed to update team member')

    await logActivity(db, {
      actor: req.user,
      action: 'user.updated',
      entityType: 'user',
      entityId: data.id,
      summary: `Updated team member ${data.full_name}`,
      metadata: parsed.data,
    })

    res.json({ user: data })
  }))

  return router
}
