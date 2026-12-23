import express from 'express'
import multer from 'multer'
import { asyncHandler, HttpError } from '../utils/errors.js'
import {
  mailAttachmentFinalizeSchema,
  mailAttachmentPrepareSchema,
  mailboxProvisionSchema,
  mailboxQuotaUpdateSchema,
  mailboxStatusUpdateSchema,
  mailDraftSaveSchema,
  mailItemStateUpdateSchema,
  mailSendSchema,
  validateBody,
} from '../utils/validation.js'
import {
  assertActiveCompanyUser,
  assertAdminUser,
  deleteDraftAttachment,
  deleteMailboxItemOrDraft,
  finalizeDraftAttachmentUpload,
  getAdminMailOverview,
  getAttachmentDownloadUrl,
  getMailboxMessageDetail,
  getMyMailboxOverview,
  listMailboxMessages,
  MAX_PROXIED_ATTACHMENT_BYTES,
  prepareDraftAttachmentUpload,
  processMailStorageCleanupQueue,
  provisionInternalMailbox,
  saveMailDraft,
  searchActiveMailboxDirectory,
  sendInternalMail,
  updateInternalMailboxQuota,
  updateInternalMailboxStatus,
  updateMailboxItemState,
  uploadDraftAttachment,
} from '../services/mailServerService.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_PROXIED_ATTACHMENT_BYTES,
    files: 1,
  },
})

function handleAttachmentUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next()
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return next(
        new HttpError(
          413,
          'Attachment exceeds the 4 MB proxied upload limit. Use /attachments/prepare and /attachments/finalize for files up to 25 MB.'
        )
      )
    }
    return next(new HttpError(400, err.message || 'Invalid attachment upload.'))
  })
}

/**
 * M-3: Shared database-backed rate limiter (via PostgreSQL check_mail_rate_limit RPC)
 * paired with a local in-memory burst guard so concurrent Vercel serverless instances
 * share authoritative per-user rate counters.
 */
function createSharedRateLimiter({ resolveSystemDb, maxRequests, windowMs, keyPrefix }) {
  const localHits = new Map()
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000))

  return async (req, res, next) => {
    try {
      const userId = req.user?.id || req.ip || 'anonymous'
      const bucketKey = `${keyPrefix}:${userId}`
      const now = Date.now()
      const cutoff = now - windowMs

      if (localHits.size > 2000) {
        for (const [k, timestamps] of localHits.entries()) {
          if (!timestamps.length || timestamps[timestamps.length - 1] <= cutoff) {
            localHits.delete(k)
          }
        }
      }

      const recent = (localHits.get(bucketKey) || []).filter((ts) => ts > cutoff)
      if (recent.length >= maxRequests) {
        const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000))
        res.setHeader('Retry-After', String(retryAfterSec))
        return next(new HttpError(429, 'Too many mail requests. Please wait a moment and try again.'))
      }

      const systemDb = resolveSystemDb ? resolveSystemDb() : null
      if (!systemDb || typeof systemDb.rpc !== 'function') {
        return next(new HttpError(503, 'Shared mail rate limit service unavailable.'))
      }

      const { data, error } = await systemDb.rpc('check_mail_rate_limit', {
        p_bucket_key: bucketKey,
        p_max_requests: maxRequests,
        p_window_seconds: windowSeconds,
      })
      if (error) {
        const errCode = String(error.code || '')
        const errMsg = String(error.message || '')
        console.error('[mailRateLimit] RPC check_mail_rate_limit failed:', {
          keyPrefix,
          code: errCode || null,
          message: errMsg || null,
        })
        const isMissingSchema =
          errCode === 'PGRST202' ||
          errCode === 'PGRST205' ||
          errCode === '42883' ||
          errCode === '42P01'
        if (isMissingSchema) {
          return next(
            new HttpError(
              503,
              'Internal Mail Server setup pending: database migration 011_internal_mail_server.sql has not been applied yet.'
            )
          )
        }
        return next(new HttpError(503, 'Failed to verify mail rate limit.'))
      }
      if (!data?.allowed) {
        const retrySec = Math.max(1, Number(data?.retry_after_seconds || 1))
        res.setHeader('Retry-After', String(retrySec))
        return next(new HttpError(429, 'Too many mail requests. Please wait a moment and try again.'))
      }

      recent.push(now)
      localHits.set(bucketKey, recent)
      return next()
    } catch (err) {
      return next(err)
    }
  }
}

export function createMailServerRouter({
  getDb,
  getSystemDb,
  getStorage,
  requireAuth,
  rateLimits = {},
} = {}) {
  const router = express.Router()
  const resolveSystemDb = () => (getSystemDb ? getSystemDb() : getDb())
  const resolveStorage = () => (getStorage ? getStorage() : null)

  const readLimiter = createSharedRateLimiter({
    resolveSystemDb,
    keyPrefix: 'mail_read',
    maxRequests: rateLimits.readMax ?? 120,
    windowMs: rateLimits.windowMs ?? 60_000,
  })
  const writeLimiter = createSharedRateLimiter({
    resolveSystemDb,
    keyPrefix: 'mail_write',
    maxRequests: rateLimits.writeMax ?? 60,
    windowMs: rateLimits.windowMs ?? 60_000,
  })
  const sendLimiter = createSharedRateLimiter({
    resolveSystemDb,
    keyPrefix: 'mail_send',
    maxRequests: rateLimits.sendMax ?? 30,
    windowMs: rateLimits.windowMs ?? 60_000,
  })

  const requireActiveUser = (req, res, next) => {
    try {
      assertActiveCompanyUser(req.user)
      return next()
    } catch (err) {
      return next(err)
    }
  }

  const requireAdmin = (req, res, next) => {
    try {
      assertAdminUser(req.user)
      return next()
    } catch (err) {
      return next(err)
    }
  }

  router.use('/mail', requireAuth, requireActiveUser)

  // --------------------------------------------------------------------------
  // Admin Mail Server Manager Routes
  // --------------------------------------------------------------------------
  router.get('/mail/admin/overview', requireAdmin, readLimiter, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const overview = await getAdminMailOverview(db, req.user)
    res.json(overview)
  }))

  router.post('/mail/admin/mailboxes', requireAdmin, writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailboxProvisionSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = resolveSystemDb()
    const mailbox = await provisionInternalMailbox(db, req.user, parsed.data)
    res.status(201).json({ mailbox })
  }))

  router.patch('/mail/admin/mailboxes/:id/status', requireAdmin, writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailboxStatusUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = resolveSystemDb()
    const mailbox = await updateInternalMailboxStatus(db, req.user, req.params.id, parsed.data.status)
    res.json({ mailbox })
  }))

  router.patch('/mail/admin/mailboxes/:id/quota', requireAdmin, writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailboxQuotaUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = resolveSystemDb()
    const result = await updateInternalMailboxQuota(db, req.user, req.params.id, parsed.data.quota_bytes)
    res.json(result)
  }))

  router.post('/mail/admin/cleanup', requireAdmin, writeLimiter, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const storage = resolveStorage()
    const limit = Number(req.body?.limit || req.query?.limit || 100)
    const force = Boolean(req.body?.force)
    const result = await processMailStorageCleanupQueue(db, storage, req.user, { limit, force })
    res.json(result)
  }))

  // --------------------------------------------------------------------------
  // User / Employee / Student Mailbox Routes
  // --------------------------------------------------------------------------
  router.get('/mail/mailbox', readLimiter, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const overview = await getMyMailboxOverview(db, req.user)
    res.json(overview)
  }))

  router.get('/mail/directory', readLimiter, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const directory = await searchActiveMailboxDirectory(db, req.user, req.query.search, {
      systemDb: resolveSystemDb(),
    })
    res.json({ mailboxes: directory })
  }))

  router.get('/mail/messages', readLimiter, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const result = await listMailboxMessages(db, req.user, req.query)
    res.json(result)
  }))

  router.get('/mail/messages/:id', readLimiter, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const detail = await getMailboxMessageDetail(db, req.user, req.params.id)
    res.json(detail)
  }))

  router.post('/mail/drafts', writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailDraftSaveSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = resolveSystemDb()
    const result = await saveMailDraft(db, req.user, parsed.data, null)
    res.status(201).json(result)
  }))

  router.put('/mail/drafts/:id', writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailDraftSaveSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = resolveSystemDb()
    const result = await saveMailDraft(db, req.user, parsed.data, req.params.id)
    res.json(result)
  }))

  router.delete('/mail/drafts/:id', writeLimiter, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const storage = resolveStorage()
    const result = await deleteMailboxItemOrDraft(db, storage, req.user, req.params.id, { byMessageId: true })
    res.json(result)
  }))

  router.post('/mail/messages/send', sendLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailSendSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const headerIdem = req.headers['x-idempotency-key']
    const payload = {
      ...parsed.data,
      client_request_id: parsed.data.client_request_id || (headerIdem ? String(headerIdem) : null),
    }

    const db = resolveSystemDb()
    const result = await sendInternalMail(db, req.user, payload)
    res.status(201).json(result)
  }))

  // Signed direct-to-Storage upload flow (supports up to 25 MB safely under Vercel 4.5 MB limit)
  router.post('/mail/drafts/:id/attachments/prepare', writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailAttachmentPrepareSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = resolveSystemDb()
    const storage = resolveStorage()
    const prepared = await prepareDraftAttachmentUpload(db, storage, req.user, req.params.id, parsed.data)
    res.status(201).json(prepared)
  }))

  router.post('/mail/drafts/:id/attachments/finalize', writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailAttachmentFinalizeSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = resolveSystemDb()
    const storage = resolveStorage()
    const finalized = await finalizeDraftAttachmentUpload(db, storage, req.user, req.params.id, parsed.data)
    res.status(201).json(finalized)
  }))

  // Direct proxied multipart upload (<= 4 MB Vercel payload compatible)
  router.post(
    '/mail/drafts/:id/attachments',
    writeLimiter,
    handleAttachmentUpload,
    asyncHandler(async (req, res) => {
      const db = resolveSystemDb()
      const storage = resolveStorage()
      const result = await uploadDraftAttachment(db, storage, req.user, req.params.id, req.file)
      res.status(201).json(result)
    })
  )

  router.delete('/mail/drafts/:id/attachments/:attachmentId', writeLimiter, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const storage = resolveStorage()
    const result = await deleteDraftAttachment(
      db,
      storage,
      req.user,
      req.params.id,
      req.params.attachmentId
    )
    res.json(result)
  }))

  router.get('/mail/attachments/:attachmentId/download', readLimiter, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const storage = resolveStorage()
    const result = await getAttachmentDownloadUrl(db, storage, req.user, req.params.attachmentId)
    res.json(result)
  }))

  router.patch('/mail/messages/:id/state', writeLimiter, asyncHandler(async (req, res) => {
    const parsed = validateBody(mailItemStateUpdateSchema, req.body)
    if (parsed.error) throw new HttpError(400, parsed.error, parsed.issues)

    const db = getDb(req.accessToken)
    const item = await updateMailboxItemState(db, req.user, req.params.id, parsed.data)
    res.json({ item })
  }))

  router.delete('/mail/messages/:id', writeLimiter, asyncHandler(async (req, res) => {
    const db = resolveSystemDb()
    const storage = resolveStorage()
    const result = await deleteMailboxItemOrDraft(db, storage, req.user, req.params.id, { byMessageId: false })
    res.json(result)
  }))

  return router
}
