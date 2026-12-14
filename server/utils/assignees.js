import { HttpError, mapSupabaseError } from './errors.js'

/**
 * Verifies assigned_employee_id belongs to an existing, active portal user account.
 */
export async function assertValidInternalAssignee(db, userId) {
  if (!userId) return null

  const { data: user, error } = await db
    .from('users')
    .select('id, is_active')
    .eq('id', userId)
    .maybeSingle()

  if (error) {
    throw mapSupabaseError(error, 'Failed to validate assigned user')
  }

  if (!user || !user.is_active) {
    throw new HttpError(400, 'Assigned user must be an active portal account.')
  }

  return user
}
