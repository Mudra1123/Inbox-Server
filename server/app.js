import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { env, isSupabaseConfigured } from './config/env.js'
import { createPublicSupabaseClient, createUserSupabaseClient, getSupabaseAdmin } from './config/supabase.js'
import { createAuthMiddleware } from './middleware/auth.js'
import { HttpError } from './utils/errors.js'
import { createAuthRouter } from './routes/auth.js'
import { createClientsRouter } from './routes/clients.js'
import { createLeadsRouter } from './routes/leads.js'
import { createProjectsRouter } from './routes/projects.js'
import { createCommunicationsRouter } from './routes/communications.js'
import { createFollowUpsRouter } from './routes/followUps.js'
import { createInboxRouter } from './routes/inbox.js'
import { createGmailRouter } from './routes/gmail.js'
import { createMailServerRouter } from './routes/mailServer.js'
import { createReportsRouter } from './routes/reports.js'
import { createActivityLogsRouter } from './routes/activityLogs.js'

export function createApp(deps = {}) {
  const app = express()

  // User-scoped JWT Supabase client preserves database RLS and record ownership.
  // Service-role access (getSystemDb) is reserved strictly for auth profile lookup/provisioning
  // and server-side Gmail OAuth / storage quota RPCs.
  const getDb =
    deps.getDb ||
    ((accessToken) => (accessToken ? createUserSupabaseClient(accessToken) : getSupabaseAdmin()))
  const getSystemDb = deps.getSystemDb || deps.getDb || (() => getSupabaseAdmin())
  const getStorage = deps.getStorage || (() => getSupabaseAdmin().storage)
  const getAdminAuth = deps.getAdminAuth || (() => getSupabaseAdmin().auth.admin)
  const getPublicAuth = deps.getPublicAuth || (() => createPublicSupabaseClient().auth)
  const { requireAuth, requireAdmin } = createAuthMiddleware({
    getDb,
    getAuthDb: getSystemDb,
    verifyToken: deps.verifyToken,
  })

  if (env.trustProxyHops > 0) {
    app.set('trust proxy', env.trustProxyHops)
  }

  app.use(helmet())
  app.use(
    cors({
      origin: env.corsOrigin ? env.corsOrigin.split(',').map((o) => o.trim()) : true,
      credentials: true,
    })
  )
  app.use(express.json({ limit: '2mb' }))

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'company-inbox-crm-api',
      phase: 2,
      supabase_configured: deps.supabaseConfigured !== undefined ? deps.supabaseConfigured : isSupabaseConfigured(),
      gmail_connected: false,
      timestamp: new Date().toISOString(),
    })
  })

  app.use('/api', createAuthRouter({ getDb, getSystemDb, getAdminAuth, getPublicAuth, requireAuth, requireAdmin }))
  app.use('/api', createClientsRouter({ getDb, requireAuth, requireAdmin }))
  app.use('/api', createLeadsRouter({ getDb, getSystemDb, requireAuth, requireAdmin }))
  app.use('/api', createProjectsRouter({ getDb, getStorage, requireAuth, requireAdmin }))
  app.use('/api', createCommunicationsRouter({ getDb, requireAuth }))
  app.use('/api', createFollowUpsRouter({ getDb, requireAuth }))
  app.use('/api', createInboxRouter({ getDb, getStorage, requireAuth, requireAdmin }))
  app.use(
    '/api',
    createGmailRouter({
      getDb,
      getSystemDb,
      getStorage,
      requireAuth,
      requireAdmin,
      oauthConfigured: deps.oauthConfigured,
      oauthExchange: deps.oauthExchange,
      gmailClientFactory: deps.gmailClientFactory,
      stateManager: deps.oauthStateManager,
      quotaBytes: deps.emailQuotaBytes,
      includeProjectDocs: deps.includeProjectDocsInQuota,
    })
  )
  app.use('/api', createReportsRouter({ getDb, requireAuth, requireAdmin }))
  app.use('/api', createActivityLogsRouter({ getDb, requireAuth, requireAdmin }))
  app.use(
    '/api',
    createMailServerRouter({
      getDb,
      getSystemDb,
      getStorage,
      requireAuth,
      rateLimits: deps.mailRateLimits,
    })
  )

  app.use('/api', (req, res, next) => {
    next(new HttpError(404, `API route not found: ${req.method} ${req.originalUrl}`))
  })

  app.use((err, req, res, next) => {
    const status = err.status || 500
    const message = err.message || 'Internal server error'
    if (status >= 500) {
      console.error(`[API Error ${status}]`, err)
    }
    res.status(status).json({
      error: message,
      details: err.details || undefined,
    })
  })

  return app
}
