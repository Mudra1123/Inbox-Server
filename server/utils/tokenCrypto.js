import crypto from 'node:crypto'

export const MIN_RECOMMENDED_ENCRYPTION_KEY_LENGTH = 32

function deriveAesKey(secret) {
  const source = String(secret || '').trim()
  if (!source) {
    throw new Error('Server encryption secret is not configured.')
  }
  return crypto.createHash('sha256').update(source).digest()
}

/**
 * Safely validates encryption key configuration without exposing any secret values.
 */
export function validateEncryptionKeyConfig({ encryptionKey, fallbackKey } = {}) {
  const dedicated = String(encryptionKey || '').trim()
  const fallback = String(fallbackKey || '').trim()

  if (!dedicated && !fallback) {
    return {
      valid: false,
      dedicated_key_configured: false,
      using_fallback: false,
      key_length_ok: false,
      warning: 'No Gmail token encryption key or server fallback key is configured.',
    }
  }

  if (!dedicated) {
    return {
      valid: true,
      dedicated_key_configured: false,
      using_fallback: true,
      key_length_ok: fallback.length >= MIN_RECOMMENDED_ENCRYPTION_KEY_LENGTH,
      warning:
        'Using fallback server key for Gmail tokens. Set a dedicated GMAIL_TOKEN_ENCRYPTION_KEY before rotating Supabase keys; re-encrypt or reconnect Gmail if changing keys.',
    }
  }

  if (dedicated.length < MIN_RECOMMENDED_ENCRYPTION_KEY_LENGTH) {
    return {
      valid: false,
      dedicated_key_configured: true,
      using_fallback: false,
      key_length_ok: false,
      warning: `GMAIL_TOKEN_ENCRYPTION_KEY is too short (${dedicated.length} chars; minimum ${MIN_RECOMMENDED_ENCRYPTION_KEY_LENGTH} recommended).`,
    }
  }

  return {
    valid: true,
    dedicated_key_configured: true,
    using_fallback: false,
    key_length_ok: true,
    warning: null,
  }
}

export function encryptToken(plaintext, secret) {
  if (!plaintext) return null
  const key = deriveAesKey(secret)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function decryptToken(payload, secret) {
  if (!payload) return null
  const parts = String(payload).split('.')
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted token payload.')
  }
  const [ivB64, tagB64, dataB64] = parts
  const key = deriveAesKey(secret)
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ])
    return decrypted.toString('utf8')
  } catch {
    throw new Error(
      'Unable to decrypt stored Gmail OAuth tokens with the configured encryption key. Reconnect Company Gmail or re-encrypt stored tokens before changing GMAIL_TOKEN_ENCRYPTION_KEY.'
    )
  }
}
