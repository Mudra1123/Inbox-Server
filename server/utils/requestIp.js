/**
 * Extract client IP safely for rate limiting.
 * - On Vercel (VERCEL env set), prefers the platform-managed `x-vercel-forwarded-for` header.
 * - Off Vercel, never trusts client-spoofable `x-vercel-forwarded-for` or leftmost `x-forwarded-for`;
 *   relies on Express `req.ip` (respecting `trust proxy`) or socket remoteAddress.
 */
export function extractClientIp(req) {
  if (!req) return 'unknown'

  if (process.env.VERCEL) {
    const vercelFwd = req.headers?.['x-vercel-forwarded-for']
    if (typeof vercelFwd === 'string' && vercelFwd.trim()) {
      const first = vercelFwd.split(',')[0].trim()
      if (first) return first.slice(0, 64)
    }
  }

  const expressIp = typeof req.ip === 'string' ? req.ip.trim() : ''
  if (expressIp) return expressIp.slice(0, 64)

  const socketIp = typeof req.socket?.remoteAddress === 'string' ? req.socket.remoteAddress.trim() : ''
  return socketIp ? socketIp.slice(0, 64) : 'unknown'
}
