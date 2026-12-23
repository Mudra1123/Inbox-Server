import createDOMPurify from 'dompurify'
import { formatPortalDateTime } from '../../utils/dateFormat'

export const COMPANY_MAIL_DOMAIN = 'tejaskpai.com'
export const COMPANY_BRAND_NAME = 'TEJASKP AI SOFTWARE'
export const DIGITAL_SIGNATURE_HEADER = 'Digital Signature'
export const MAX_PROXIED_ATTACHMENT_BYTES = 4 * 1024 * 1024 // 4 MB
export const MAX_MAIL_ATTACHMENT_BYTES = 25 * 1024 * 1024 // 25 MB
export const DEFAULT_QUOTA_GB = 5
export const GB_IN_BYTES = 1024 * 1024 * 1024

const SAFE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function resolveDOMPurify() {
  if (typeof createDOMPurify?.sanitize === 'function') return createDOMPurify
  if (typeof window !== 'undefined' && typeof createDOMPurify === 'function') {
    return createDOMPurify(window)
  }
  return null
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Sanitize email HTML using DOMPurify with strict tag/attribute allowlists
 * and safe external link enforcement. Never falls back to raw HTML.
 */
export function sanitizeEmailBodyHtml(rawHtml) {
  if (!rawHtml || typeof rawHtml !== 'string') return ''
  const purifier = resolveDOMPurify()
  if (!purifier) {
    return `<pre style="white-space:pre-wrap;font-family:inherit;">${escapeHtml(rawHtml)}</pre>`
  }

  if (typeof purifier.addHook === 'function' && !purifier.__mailLinkHookAdded) {
    purifier.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        const href = String(node.getAttribute('href') || '').trim()
        const normalized = href.replace(/[\u0000-\u0020]+/g, '')
        if (!/^(https?:|mailto:|#)/i.test(normalized)) {
          node.removeAttribute('href')
        } else {
          node.setAttribute('target', '_blank')
          node.setAttribute('rel', 'noopener noreferrer')
        }
      }
    })
    purifier.__mailLinkHookAdded = true
  }

  return purifier.sanitize(rawHtml, {
    ALLOWED_TAGS: [
      'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's',
      'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4',
      'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a',
    ],
    ALLOWED_ATTR: ['href', 'target', 'rel'],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'button', 'meta', 'link', 'base'],
    FORBID_ATTR: ['style', 'srcdoc', 'formaction'],
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|#)/i,
  })
}

/** Build a self-contained HTML document string for a sandbox="" iframe reader. */
export function buildSandboxedEmailDocument(rawHtml) {
  const cleanHtml = sanitizeEmailBodyHtml(rawHtml)
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body {
    margin: 0;
    padding: 4px 2px;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 13.5px;
    line-height: 1.6;
    color: #1e293b;
    word-break: break-word;
  }
  a { color: #2563eb; text-decoration: underline; }
  blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #cbd5e1; color: #475569; }
  pre, code { background: #f1f5f9; border-radius: 4px; padding: 2px 5px; font-size: 12.5px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
</style>
</head>
<body>${cleanHtml}</body>
</html>`
}

export function formatMailBytes(bytes) {
  const b = Number(bytes || 0)
  if (!Number.isFinite(b) || b <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const idx = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)))
  return `${(b / 1024 ** idx).toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`
}

export function formatMailDate(value) {
  return formatPortalDateTime(value)
}

export function formatMailDateTime(value) {
  return formatPortalDateTime(value)
}

export function validateInternalRecipientEmail(rawEmail, domain = COMPANY_MAIL_DOMAIN) {
  const email = String(rawEmail || '').trim().toLowerCase()
  if (!email) return { valid: false, error: 'Email address cannot be empty.' }
  if (!SAFE_EMAIL_RE.test(email)) return { valid: false, error: `"${email}" is not a valid email address.` }
  if (!email.endsWith(`@${domain.toLowerCase()}`)) {
    return {
      valid: false,
      error: `Only internal @${domain} mailboxes are permitted ("${email}" is outside company mail).`,
    }
  }
  return { valid: true, email }
}

export function getInitials(name, email) {
  const src = String(name || email || 'CM').trim()
  const parts = src.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return src.slice(0, 2).toUpperCase()
}

export function extractCompanyEmailLocalPart(rawEmail, domain = COMPANY_MAIL_DOMAIN) {
  const email = String(rawEmail || '').trim().toLowerCase()
  const suffix = `@${domain.toLowerCase()}`
  return email.endsWith(suffix) ? email.slice(0, -suffix.length) : ''
}

export function sanitizeCompanyEmailLocalPartInput(rawValue, domain = COMPANY_MAIL_DOMAIN) {
  const cleaned = String(rawValue || '').replace(/\s+/g, '').toLowerCase()
  const suffix = `@${domain.toLowerCase()}`
  return cleaned.endsWith(suffix) ? cleaned.slice(0, -suffix.length) : cleaned
}

export function buildCompanyEmailFromLocalPart(rawLocalPart, domain = COMPANY_MAIL_DOMAIN) {
  const cleaned = sanitizeCompanyEmailLocalPartInput(rawLocalPart, domain)
  if (!cleaned) {
    return { valid: false, error: 'Company email username is required.' }
  }
  if (cleaned.includes('@')) {
    return {
      valid: false,
      error: `Company email must end with @${domain} (external domains like @gmail.com are not allowed).`,
    }
  }
  if (!/^[a-z0-9._-]+$/.test(cleaned)) {
    return {
      valid: false,
      error: 'Email username may contain only letters, numbers, dots (.), underscores (_), and hyphens (-).',
    }
  }
  return { valid: true, email: `${cleaned}@${domain.toLowerCase()}` }
}

const TRAILING_DIGITAL_SIG_RE =
  /(?:^|\r?\n\r?\n?)--\r?\nDigital Signature\r?\n([^\r\n]+)\r?\n([^\r\n]+?) \| ([^\r\n]+)\r?\n([^\s\r\n@]+@[^\s\r\n]+)\s*$/

/** Build composer digital signature using verified user name, designation, and company mailbox. */
export function buildComposerDigitalSignature({ user = null, mailbox = null, signature = null } = {}) {
  const role = String(signature?.role || user?.role || mailbox?.account_type || 'employee')
    .trim()
    .toLowerCase()
  const name =
    String(signature?.name || user?.full_name || mailbox?.display_name || '').trim() ||
    (role === 'admin' ? 'Administrator' : 'Team Member')
  const designation =
    String(signature?.designation || user?.job_title || mailbox?.designation || '').trim() ||
    (role === 'admin' ? 'Administrator' : 'Employee')
  const company = String(signature?.company || COMPANY_BRAND_NAME).trim() || COMPANY_BRAND_NAME
  const email = String(signature?.email || mailbox?.email_address || user?.email || '')
    .trim()
    .toLowerCase()

  const text = `--\n${DIGITAL_SIGNATURE_HEADER}\n${name}\n${designation} | ${company}${email ? `\n${email}` : ''}`
  return { name, designation, company, email, role, text }
}

export function stripTrailingDigitalSignature(bodyText, expectedFromEmail = '') {
  const text = String(bodyText ?? '')
  const match = text.match(TRAILING_DIGITAL_SIG_RE)
  if (!match) return text
  const sigEmail = String(match[4] || '').trim().toLowerCase()
  const expected = String(expectedFromEmail || '').trim().toLowerCase()
  if (expected && sigEmail !== expected) {
    return text
  }
  return text.slice(0, match.index).replace(/\s+$/, '')
}

export function appendDigitalSignatureToBody(bodyText, signature) {
  if (!signature?.text) return String(bodyText ?? '')
  const base = stripTrailingDigitalSignature(bodyText, signature.email).replace(/\s+$/, '')
  return base ? `${base}\n\n${signature.text}` : signature.text
}

export function splitBodyAndDigitalSignature(bodyText, expectedFromEmail = '') {
  const text = String(bodyText ?? '')
  const match = text.match(TRAILING_DIGITAL_SIG_RE)
  if (!match) return { body: text, signature: null }
  const sigEmail = String(match[4] || '').trim().toLowerCase()
  const expected = String(expectedFromEmail || '').trim().toLowerCase()
  if (expected && sigEmail !== expected) {
    return { body: text, signature: null }
  }
  const body = text.slice(0, match.index).replace(/\s+$/, '')
  return {
    body,
    signature: {
      name: String(match[1] || '').trim(),
      designation: String(match[2] || '').trim(),
      company: String(match[3] || '').trim(),
      email: sigEmail,
    },
  }
}
