import dotenv from 'dotenv'

dotenv.config()

export const DEFAULT_EMAIL_QUOTA_BYTES = 5 * 1024 * 1024 * 1024 // 5 GB

export const env = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
  supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
  supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  storageBucket: (process.env.SUPABASE_STORAGE_BUCKET || 'project-documents').trim(),

  // Phase 3: Google Gmail OAuth & Email Archive Storage (Server-side only)
  googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
  googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
  googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI || 'http://localhost:4000/api/gmail/oauth/callback').trim(),
  gmailAccountEmail: (process.env.GMAIL_ACCOUNT_EMAIL || '').trim(),
  gmailArchiveBucket: (process.env.GMAIL_ARCHIVE_BUCKET || 'email-archives').trim(),
  gmailStorageQuotaBytes: Number(process.env.GMAIL_STORAGE_QUOTA_BYTES || DEFAULT_EMAIL_QUOTA_BYTES),
  gmailIncludeProjectDocsInQuota: String(process.env.GMAIL_INCLUDE_PROJECT_DOCS_IN_QUOTA || 'false').toLowerCase() === 'true',
  gmailTokenEncryptionKey: (process.env.GMAIL_TOKEN_ENCRYPTION_KEY || '').trim(),

  // Stage 1: Provisioning & Auth Preparation (External email sending remains disabled until approved)
  externalEmailSendingEnabled: String(process.env.EXTERNAL_EMAIL_SENDING_ENABLED || 'false').toLowerCase() === 'true',
  portalPublicUrl: (process.env.PORTAL_PUBLIC_URL || 'http://localhost:5173').trim(),
  authSetupTokenTtlHours: Math.max(1, Number(process.env.AUTH_SETUP_TOKEN_TTL_HOURS || 24)),
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS || (process.env.VERCEL ? 1 : 0)),
}

export function isSupabaseConfigured() {
  return Boolean(
    env.supabaseUrl &&
    env.supabaseAnonKey &&
    env.supabaseServiceRoleKey &&
    !env.supabaseUrl.includes('your-project-ref')
  )
}

export function isGoogleOAuthConfigured() {
  return Boolean(
    env.googleClientId &&
    env.googleClientSecret &&
    env.googleRedirectUri &&
    !env.googleClientId.includes('your-google') &&
    !env.googleClientSecret.includes('your-google')
  )
}
