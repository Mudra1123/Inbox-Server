export async function logActivity(db, { actor, action, entityType, entityId = null, summary, metadata = {} }) {
  if (!db) return
  try {
    await db.from('activity_logs').insert({
      actor_id: actor?.id || null,
      actor_email: actor?.email || null,
      action,
      entity_type: entityType,
      entity_id: entityId,
      summary,
      metadata,
    })
  } catch (err) {
    console.error('[activity_logs] Failed to record activity:', err?.message || err)
  }
}
