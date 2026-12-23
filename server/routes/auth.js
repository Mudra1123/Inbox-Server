import crypto from 'node:crypto'
import express from 'express'
import { z } from 'zod'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { logActivity } from '../utils/activity.js'
import { extractClientIp } from '../utils/requestIp.js'
import {
  authChangePasswordSchema,
  authCompleteSetupSchema,
  authLoginSchema,
  profileSelfUpdateSchema,
  userCreateSchema,
  userUpdateSchema,
  validateBody,
} from '../utils/validation.js'
import {
  authenticateWithIdentifier,
  completePasswordSetupWithToken,
  isMissingMigration014Error,
  provisionMailboxForNewEmployee,
  recordAdminProvisioningDelivery,
  sanitizeDirectoryUser,
  sanitizeSafeUserForSelf,
} from '../services/provisioningService.js'

function computeInitials(fullName, email) {
  const src = String(fullName || email || 'U').trim()
  const parts = src.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return src.slice(0, 2).toUpperCase()
}

export function createAuthRouter({ getDb, getSystemDb, getAdminAuth, getPublicAuth, requireAuth, requireAdmin }) {
  const router = express.Router()
  const adminOnly = requireAdmin || ((req, res, next) => {
    if (req.user?.role !== 'admin') {
      return next(new HttpError(403, 'Administrator access required.'))
    }
    return next()
  })

  router.post('/auth/login', asyncHandler(async (req, res) => {
    const parsed = validateBody(authLoginSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const sysDb = getSystemDb ? getSystemDb() : getDb()
    const publicAuth = getPublicAuth ? getPublicAuth() : null
    const ip = extractClientIp(req)

    const result = await authenticateWithIdentifier({
      sysDb,
      publicAuth,
      identifier: parsed.data.identifier,
      password: parsed.data.password,
      ip,
    })

    res.json(result)
  }))

  router.post('/auth/complete-setup', asyncHandler(async (req, res) => {
    const parsed = validateBody(authCompleteSetupSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const sysDb = getSystemDb ? getSystemDb() : getDb()
    const adminAuth = getAdminAuth ? getAdminAuth() : null
    const ip = extractClientIp(req)

    const result = await completePasswordSetupWithToken({
      sysDb,
      adminAuth,
      rawToken: parsed.data.token,
      newPassword: parsed.data.password,
      ip,
    })

    res.json(result)
  }))

  router.post('/auth/change-password', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(authChangePasswordSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const { current_password: currentPassword, new_password: newPassword } = parsed.data
    const publicAuth = getPublicAuth ? getPublicAuth() : null
    const adminAuth = getAdminAuth ? getAdminAuth() : null
    const sysDb = getSystemDb ? getSystemDb() : getDb(req.accessToken)

    if (!adminAuth || typeof adminAuth.updateUserById !== 'function') {
      throw new HttpError(503, 'Supabase Auth Admin API is unavailable.')
    }

    if (!req.user.must_change_password) {
      if (!currentPassword) {
        throw new HttpError(400, 'Current password is required to change your password.')
      }
      if (!publicAuth || typeof publicAuth.signInWithPassword !== 'function') {
        throw new HttpError(503, 'Password verification service is unavailable.')
      }
      const { error: verifyErr } = await publicAuth.signInWithPassword({
        email: String(req.user.email || '').toLowerCase(),
        password: currentPassword,
      })
      if (verifyErr) {
        throw new HttpError(401, 'Current password is incorrect.')
      }
      if (currentPassword === newPassword) {
        throw new HttpError(400, 'New password must be different from your current password.')
      }
    }

    const { error: authErr } = await adminAuth.updateUserById(req.user.id, { password: newPassword })
    if (authErr) {
      throw new HttpError(400, authErr.message || 'Failed to update password.')
    }

    const nowIso = new Date().toISOString()
    let updatedUser = { ...req.user, must_change_password: false }
    if (Object.prototype.hasOwnProperty.call(req.user, 'must_change_password')) {
      const { data: upd, error: updErr } = await sysDb
        .from('users')
        .update({
          must_change_password: false,
          temp_password_expires_at: null,
          password_changed_at: nowIso,
        })
        .eq('id', req.user.id)
        .select('*')
        .single()
      if (!updErr && upd) updatedUser = upd
    }

    await logActivity(sysDb, {
      actor: req.user,
      action: 'user.password_changed',
      entityType: 'user',
      entityId: req.user.id,
      summary: `${req.user.full_name} updated account password`,
      metadata: { password_changed: true },
    })

    res.json({ updated: true, user: sanitizeSafeUserForSelf(updatedUser) })
  }))

  router.get('/auth/me', requireAuth, asyncHandler(async (req, res) => {
    res.json({ user: req.user })
  }))

  router.get('/profile', requireAuth, asyncHandler(async (req, res) => {
    res.json({ profile: sanitizeSafeUserForSelf(req.user) })
  }))

  router.patch('/profile', requireAuth, asyncHandler(async (req, res) => {
    const parsed = validateBody(profileSelfUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const sysDb = getSystemDb ? getSystemDb() : getDb(req.accessToken)
    const patch = {}
    if (parsed.data.full_name !== undefined) {
      patch.full_name = parsed.data.full_name
      patch.avatar_initials = computeInitials(parsed.data.full_name, req.user.email)
    }
    if (parsed.data.personal_email !== undefined) {
      if (parsed.data.personal_email && parsed.data.personal_email === String(req.user.email || '').toLowerCase()) {
        throw new HttpError(400, 'Personal email must be different from your company login email.')
      }
      patch.personal_email = parsed.data.personal_email
    }

    const { data, error } = await sysDb
      .from('users')
      .update(patch)
      .eq('id', req.user.id)
      .select('*')
      .single()

    if (error) {
      if (isMissingMigration014Error(error) && 'personal_email' in patch) {
        throw new HttpError(503, 'Saving personal email requires database Migration 014.')
      }
      throw mapSupabaseError(error, 'Failed to update profile')
    }

    await logActivity(sysDb, {
      actor: req.user,
      action: 'user.profile_updated',
      entityType: 'user',
      entityId: req.user.id,
      summary: `${data.full_name} updated own profile settings`,
    })

    res.json({ profile: sanitizeSafeUserForSelf(data) })
  }))

  router.get('/users', requireAuth, asyncHandler(async (req, res) => {
    const isAdmin = req.user?.role === 'admin'
    const db = getDb(req.accessToken)

    let usersList = []
    if (isAdmin) {
      const adminDb = getSystemDb ? getSystemDb() : db
      const extendedRes = await adminDb
        .from('users')
        .select('id, email, full_name, role, job_title, avatar_initials, is_active, portal_id, personal_email, must_change_password, last_login_at, created_at')
        .order('full_name', { ascending: true })

      if (extendedRes.error && isMissingMigration014Error(extendedRes.error)) {
        const baseRes = await db
          .from('users')
          .select('id, email, full_name, role, job_title, avatar_initials, is_active, created_at')
          .order('full_name', { ascending: true })
        if (baseRes.error) throw mapSupabaseError(baseRes.error, 'Failed to fetch team members')
        usersList = baseRes.data || []
      } else if (extendedRes.error) {
        throw mapSupabaseError(extendedRes.error, 'Failed to fetch team members')
      } else {
        usersList = extendedRes.data || []
      }

      const deliveryByUserId = new Map()
      const delRes = await adminDb
        .from('employee_credential_deliveries')
        .select('id, user_id, recipient_personal_email, delivery_type, provider, status, expires_at, sent_at, error_message, created_at')
        .order('created_at', { ascending: false })
      if (!delRes.error && Array.isArray(delRes.data)) {
        for (const row of delRes.data) {
          if (!deliveryByUserId.has(row.user_id)) deliveryByUserId.set(row.user_id, row)
        }
      }

      return res.json({
        users: usersList.map((u) => sanitizeDirectoryUser(u, { isAdmin: true, deliveryByUserId })),
      })
    }

    const { data, error } = await db
      .from('users')
      .select('id, email, full_name, role, job_title, avatar_initials, is_active, created_at')
      .order('full_name', { ascending: true })
    if (error) throw mapSupabaseError(error, 'Failed to fetch team members')
    return res.json({
      users: (data || []).map((u) => sanitizeDirectoryUser(u, { isAdmin: false })),
    })
  }))

  router.post('/users', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const parsed = validateBody(userCreateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const adminAuth = getAdminAuth ? getAdminAuth() : null
    if (!adminAuth) {
      throw new HttpError(503, 'Supabase Auth Admin API is unavailable.')
    }

    const {
      email,
      full_name,
      password: suppliedPassword,
      job_title,
      portal_id: portalId,
      personal_email: personalEmail,
      is_active: requestedActive = false,
      provision_mailbox: provisionMailbox = false,
    } = parsed.data
    const sysDb = getSystemDb ? getSystemDb() : getDb(req.accessToken)
    const shouldActivate = Boolean(requestedActive)

    if (provisionMailbox && !shouldActivate) {
      throw new HttpError(400, 'Activate the employee account before provisioning an internal mailbox.')
    }

    if (portalId) {
      const { data: dupPortal, error: portalErr } = await sysDb
        .from('users')
        .select('id')
        .eq('portal_id', portalId)
        .maybeSingle()
      if (portalErr && isMissingMigration014Error(portalErr)) {
        throw new HttpError(503, 'Portal ID provisioning requires database Migration 014.')
      }
      if (portalErr) throw mapSupabaseError(portalErr, 'Failed to verify Portal ID uniqueness')
      if (dupPortal) {
        throw new HttpError(409, 'A workspace account with this Portal ID already exists.')
      }
    }

    // Ephemeral high-entropy initial seed if onboarding uses a single-use setup link; never persisted/logged
    const initialAuthPassword = suppliedPassword || `${crypto.randomBytes(24).toString('hex')}Aa1!`

    const { data: createdAuth, error: authErr } = await adminAuth.createUser({
      email: email.toLowerCase(),
      password: initialAuthPassword,
      email_confirm: true,
      user_metadata: { full_name },
    })
    if (authErr) throw new HttpError(400, authErr.message || 'Failed to create auth user')

    const initials = computeInitials(full_name, email)
    const baseUserRow = {
      id: createdAuth.user.id,
      email: email.toLowerCase(),
      full_name,
      role: 'employee',
      job_title: job_title || null,
      avatar_initials: initials,
      is_active: shouldActivate,
    }

    const extendedUserRow = {
      ...baseUserRow,
      must_change_password: true,
      provisioned_by: req.user.id,
      ...(portalId ? { portal_id: portalId } : {}),
      ...(personalEmail ? { personal_email: personalEmail } : {}),
    }

    let userRow = null
    let upsertResult = await sysDb
      .from('users')
      .upsert(extendedUserRow)
      .select('*')
      .single()

    if (upsertResult.error && isMissingMigration014Error(upsertResult.error) && !portalId && !personalEmail) {
      upsertResult = await sysDb
        .from('users')
        .upsert(baseUserRow)
        .select('*')
        .single()
    }

    if (upsertResult.error) {
      if (typeof adminAuth.deleteUser === 'function') {
        try {
          await adminAuth.deleteUser(createdAuth.user.id)
        } catch {
          // Best-effort cleanup
        }
      }
      if (isMissingMigration014Error(upsertResult.error)) {
        throw new HttpError(503, 'Provisioning with Portal ID or personal email requires database Migration 014.')
      }
      throw mapSupabaseError(upsertResult.error, 'Failed to save user profile')
    }
    userRow = upsertResult.data

    let mailbox = null
    if (provisionMailbox) {
      try {
        const localPart = email.toLowerCase().split('@')[0]
        mailbox = await provisionMailboxForNewEmployee(sysDb, req.user, {
          targetUser: userRow,
          localPart,
        })
      } catch (mbErr) {
        try {
          await sysDb.from('users').delete().eq('id', userRow.id)
        } catch {
          // Non-fatal fallback; ensure Auth cleanup proceeds
        }
        if (typeof adminAuth.deleteUser === 'function') {
          try {
            await adminAuth.deleteUser(createdAuth.user.id)
          } catch {
            // Best-effort cleanup
          }
        }
        throw mbErr
      }
    }

    let delivery = null
    if (personalEmail) {
      delivery = await recordAdminProvisioningDelivery(sysDb, req.user, {
        targetUser: userRow,
        deliveryType: 'welcome_setup_link',
      })
    }

    await logActivity(sysDb, {
      actor: req.user,
      action: 'user.created',
      entityType: 'user',
      entityId: userRow.id,
      summary: `Created workspace user ${full_name} (${email})`,
      metadata: {
        role: 'employee',
        portal_id: portalId || null,
        mailbox_provisioned: Boolean(mailbox),
      },
    })

    res.status(201).json({
      user: sanitizeDirectoryUser(userRow, { isAdmin: true }),
      mailbox,
      delivery,
    })
  }))

  router.post('/users/:id/welcome-email/retry', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const sysDb = getSystemDb ? getSystemDb() : getDb(req.accessToken)
    const { data: targetUser, error: findErr } = await sysDb
      .from('users')
      .select('id, email, full_name, role, is_active, portal_id, personal_email')
      .eq('id', req.params.id)
      .maybeSingle()

    if (findErr && isMissingMigration014Error(findErr)) {
      throw new HttpError(503, 'Onboarding delivery tracking requires database Migration 014.')
    }
    if (findErr) throw mapSupabaseError(findErr, 'Failed to look up user account')
    if (!targetUser) throw new HttpError(404, 'Team member not found.')
    if (!targetUser.is_active) {
      throw new HttpError(400, 'Cannot send onboarding instructions to an inactive account.')
    }
    if (!targetUser.personal_email) {
      throw new HttpError(400, 'Add a personal email address for this employee before sending onboarding instructions.')
    }

    const delivery = await recordAdminProvisioningDelivery(sysDb, req.user, {
      targetUser,
      deliveryType: 'welcome_setup_link',
    })

    res.json({ delivery })
  }))

  router.put('/users/:id', requireAuth, adminOnly, asyncHandler(async (req, res) => {
    const parsed = validateBody(userUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getSystemDb ? getSystemDb() : getDb(req.accessToken)
    const { data: targetUser, error: targetErr } = await db
      .from('users')
      .select('*')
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

    const { password: nextPassword, ...profileFields } = parsed.data
    const updatePatch = { ...profileFields }
    if (updatePatch.full_name) {
      updatePatch.avatar_initials = computeInitials(
        updatePatch.full_name,
        updatePatch.email || targetUser.email
      )
    }

    if (updatePatch.portal_id && updatePatch.portal_id !== targetUser.portal_id) {
      const { data: existingPortalUser, error: dupPortalErr } = await db
        .from('users')
        .select('id')
        .eq('portal_id', updatePatch.portal_id)
        .maybeSingle()
      if (dupPortalErr && isMissingMigration014Error(dupPortalErr)) {
        throw new HttpError(503, 'Portal ID updates require database Migration 014.')
      }
      if (dupPortalErr) throw mapSupabaseError(dupPortalErr, 'Failed to verify Portal ID uniqueness')
      if (existingPortalUser && existingPortalUser.id !== targetUser.id) {
        throw new HttpError(409, 'A workspace account with this Portal ID already exists.')
      }
    }

    const emailChanged = Boolean(updatePatch.email && updatePatch.email !== targetUser.email)
    if (emailChanged) {
      const { data: existingEmailUser, error: dupErr } = await db
        .from('users')
        .select('id')
        .eq('email', updatePatch.email)
        .maybeSingle()
      if (dupErr) throw mapSupabaseError(dupErr, 'Failed to verify company email uniqueness')
      if (existingEmailUser && existingEmailUser.id !== targetUser.id) {
        throw new HttpError(409, 'A workspace account with this @tejaskpai.com email already exists.')
      }
    }

    const adminAuth = getAdminAuth ? getAdminAuth() : null
    if (nextPassword && (!adminAuth || typeof adminAuth.updateUserById !== 'function')) {
      throw new HttpError(503, 'Supabase Auth Admin API is unavailable to update password.')
    }

    if (nextPassword) {
      updatePatch.must_change_password = true
    }

    // Update public.users BEFORE Supabase Auth so DB validation / missing Migration 014 errors
    // never leave Auth email or password out of sync with public.users.
    let data = null
    const dbPatchKeys = Object.keys(updatePatch)
    if (dbPatchKeys.length > 0) {
      let upd = await db
        .from('users')
        .update(updatePatch)
        .eq('id', req.params.id)
        .select('*')
        .single()
      if (
        upd.error &&
        isMissingMigration014Error(upd.error) &&
        !('portal_id' in profileFields) &&
        !('personal_email' in profileFields) &&
        'must_change_password' in updatePatch
      ) {
        const { must_change_password: _ignored, ...basePatch } = updatePatch
        if (Object.keys(basePatch).length > 0) {
          upd = await db
            .from('users')
            .update(basePatch)
            .eq('id', req.params.id)
            .select('*')
            .single()
        } else {
          upd = await db.from('users').select('*').eq('id', req.params.id).single()
        }
      }
      if (upd.error) {
        if (isMissingMigration014Error(upd.error) && ('portal_id' in updatePatch || 'personal_email' in updatePatch)) {
          throw new HttpError(503, 'Updating Portal ID or personal email requires database Migration 014.')
        }
        throw mapSupabaseError(upd.error, 'Failed to update team member')
      }
      data = upd.data
    } else {
      const refetch = await db
        .from('users')
        .select('*')
        .eq('id', req.params.id)
        .single()
      if (refetch.error) throw mapSupabaseError(refetch.error, 'Failed to load updated team member')
      data = refetch.data
    }

    if ((emailChanged || nextPassword) && adminAuth && typeof adminAuth.updateUserById === 'function') {
      const authPatch = {}
      if (emailChanged) {
        authPatch.email = updatePatch.email
        authPatch.email_confirm = true
      }
      if (nextPassword) {
        authPatch.password = nextPassword
      }
      const { error: authUpdateErr } = await adminAuth.updateUserById(req.params.id, authPatch)
      if (authUpdateErr) {
        // Compensate public.users changes if Supabase Auth update fails
        if (dbPatchKeys.length > 0) {
          const rollbackPatch = {}
          for (const key of dbPatchKeys) {
            if (Object.prototype.hasOwnProperty.call(targetUser, key)) {
              rollbackPatch[key] = targetUser[key]
            }
          }
          if (Object.keys(rollbackPatch).length > 0) {
            try {
              await db.from('users').update(rollbackPatch).eq('id', req.params.id)
            } catch {
              // Best-effort DB rollback
            }
          }
        }
        throw new HttpError(400, authUpdateErr.message || 'Failed to update authentication credentials')
      }
    }

    const auditMetadata = { ...profileFields }
    if (nextPassword) auditMetadata.password_updated = true

    const statusChanged = parsed.data.is_active !== undefined && parsed.data.is_active !== targetUser.is_active
    const auditAction = nextPassword && Object.keys(profileFields).length === 0
      ? 'user.password_reset'
      : statusChanged
        ? (parsed.data.is_active ? 'user.activated' : 'user.deactivated')
        : 'user.updated'

    await logActivity(db, {
      actor: req.user,
      action: auditAction,
      entityType: 'user',
      entityId: data.id,
      summary: `Updated team member ${data.full_name}`,
      metadata: auditMetadata,
    })

    res.json({ user: sanitizeDirectoryUser(data, { isAdmin: true }) })
  }))

  router.delete('/users/:id', requireAuth, asyncHandler(async (req, res) => {
    if (req.user?.role !== 'admin') {
      throw new HttpError(403, 'Only administrators have permission to delete user accounts.')
    }

    const idCheck = z.string().uuid('Invalid user ID').safeParse(req.params.id)
    if (!idCheck.success) {
      throw new HttpError(400, 'Invalid user ID')
    }

    if (req.params.id === req.user.id) {
      throw new HttpError(403, 'You cannot delete your own active administrator account.')
    }

    const sysDb = getSystemDb ? getSystemDb() : getDb(req.accessToken)
    const { data: targetUser, error: targetErr } = await sysDb
      .from('users')
      .select('id, full_name, email, role, is_active')
      .eq('id', req.params.id)
      .maybeSingle()
    if (targetErr) throw mapSupabaseError(targetErr, 'Failed to look up user account')
    if (!targetUser) {
      throw new HttpError(404, 'Team member not found.')
    }

    if (targetUser.is_active) {
      const { data: activeUsers, error: activeErr } = await sysDb
        .from('users')
        .select('id, role')
        .eq('is_active', true)
      if (activeErr) throw mapSupabaseError(activeErr, 'Failed to verify active users')

      const remainingActive = (activeUsers || []).filter((u) => u.id !== targetUser.id)
      if (remainingActive.length === 0) {
        throw new HttpError(409, 'Cannot delete the last active workspace user. Deactivate or create another account first.')
      }
      if (targetUser.role === 'admin' && !remainingActive.some((u) => u.role === 'admin')) {
        throw new HttpError(409, 'Cannot delete the last active administrator account.')
      }
    }

    const referenceChecks = [
      { table: 'clients', col: 'assigned_employee_id', label: 'assigned clients' },
      { table: 'leads', col: 'assigned_employee_id', label: 'assigned leads' },
      { table: 'projects', col: 'assigned_employee_id', label: 'assigned projects' },
      { table: 'communication_logs', col: 'employee_id', label: 'communication logs' },
      { table: 'follow_ups', col: 'assigned_employee_id', label: 'assigned follow-ups' },
    ]
    const blockers = []
    for (const ref of referenceChecks) {
      const { data: refs, error: refErr } = await sysDb
        .from(ref.table)
        .select('id')
        .eq(ref.col, targetUser.id)
        .limit(1)
      if (refErr) throw mapSupabaseError(refErr, `Failed to verify ${ref.label} references`)
      if ((refs || []).length > 0) {
        blockers.push(ref.label)
      }
    }

    // Check internal mailbox records if Migration 011 tables exist; ignore missing-table errors while 011 is unapplied
    const { data: mailboxRow, error: mailboxCheckErr } = await sysDb
      .from('internal_mailboxes')
      .select('id, email_address, status')
      .eq('user_id', targetUser.id)
      .maybeSingle()
    if (mailboxCheckErr) {
      const mbCode = String(mailboxCheckErr.code || '')
      const mbMsg = String(mailboxCheckErr.message || '')
      const isMissingTable =
        mbCode === 'PGRST205' ||
        mbCode === '42P01' ||
        /could not find the table|does not exist|schema cache/i.test(mbMsg)
      if (!isMissingTable) {
        throw mapSupabaseError(mailboxCheckErr, 'Failed to verify internal mailbox dependencies')
      }
    } else if (mailboxRow) {
      blockers.push(`provisioned company mailbox (${mailboxRow.email_address})`)
    }

    if (blockers.length > 0) {
      throw new HttpError(
        409,
        `Cannot permanently delete ${targetUser.full_name} because they still have dependent records (${blockers.join(', ')}). Reassign or revoke those dependencies first, or deactivate the account instead to preserve history.`,
        { blockers, safe_alternative: 'deactivate' }
      )
    }

    const adminAuth = getAdminAuth ? getAdminAuth() : null
    if (!adminAuth || typeof adminAuth.deleteUser !== 'function') {
      throw new HttpError(503, 'Supabase Auth Admin API is unavailable.')
    }

    const { error: authDelErr } = await adminAuth.deleteUser(req.params.id)
    if (authDelErr) {
      const msg = String(authDelErr.message || '')
      if (!/not\s*found/i.test(msg)) {
        throw new HttpError(400, msg || 'Failed to delete authentication user')
      }
    }

    const { error: dbDelErr } = await sysDb
      .from('users')
      .delete()
      .eq('id', req.params.id)
    if (dbDelErr) throw mapSupabaseError(dbDelErr, 'Failed to delete user profile')

    await logActivity(sysDb, {
      actor: req.user,
      action: 'user.deleted',
      entityType: 'user',
      entityId: targetUser.id,
      summary: `Permanently deleted user account ${targetUser.full_name} (${targetUser.email})`,
    })

    res.json({ deleted: true, id: targetUser.id, email: targetUser.email })
  }))

  return router
}
