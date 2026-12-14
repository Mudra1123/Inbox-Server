import crypto from 'node:crypto'

function deriveAesKey(secret) {
  const source = String(secret || '').trim()
  if (!source) {
    throw new Error('Server encryption secret is not configured.')
  }
  return crypto.createHash('sha256').update(source).digest()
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
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ])
  return decrypted.toString('utf8')
}
