import express from 'express'
import { asyncHandler, mapSupabaseError } from '../utils/errors.js'

export function createActivityLogsRouter({ getDb, requireAuth }) {
  const router = express.Router()

  router.get('/activity-logs', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const limit = Math.min(Number(req.query.limit || 50), 200)
    const { data, error } = await db
      .from('activity_logs')
      .select('*, actor:users!activity_logs_actor_id_fkey(id, full_name, avatar_initials, role)')
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) throw mapSupabaseError(error, 'Failed to fetch activity logs')
    res.json({ activity_logs: data || [] })
  }))

  return router
}
