const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function parsePortalDate(value) {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  const str = String(value).trim()
  const dateOnly = DATE_ONLY_RE.exec(str)
  if (dateOnly) {
    const [, y, m, d] = dateOnly
    return new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0)
  }
  const parsed = new Date(str)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function hasExplicitTime(value) {
  if (value instanceof Date) return true
  const str = String(value || '')
  return /T\d{2}:\d{2}|\s\d{1,2}:\d{2}/.test(str)
}

export function formatPortalDate(value) {
  const d = parsePortalDate(value)
  if (!d) return '—'
  return new Intl.DateTimeFormat('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(d)
}

export function formatPortalDateTime(value) {
  const d = parsePortalDate(value)
  if (!d) return '—'
  return new Intl.DateTimeFormat('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)
}

export function formatPortalSmartDate(value) {
  if (!value) return '—'
  return hasExplicitTime(value) ? formatPortalDateTime(value) : formatPortalDate(value)
}

export function extractDateKey(value) {
  if (!value) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    const y = value.getFullYear()
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const d = String(value.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  const str = String(value).trim()
  const direct = DATE_ONLY_RE.exec(str)
  if (direct) return str
  const parsed = new Date(str)
  if (Number.isNaN(parsed.getTime())) return str.slice(0, 10)
  const y = parsed.getFullYear()
  const m = String(parsed.getMonth() + 1).padStart(2, '0')
  const d = String(parsed.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function matchesDateRange(value, startDate, endDate) {
  const start = String(startDate || '').trim()
  const end = String(endDate || '').trim()
  if (!start && !end) return true
  const key = extractDateKey(value)
  if (!key) return false
  if (start && key < start) return false
  if (end && key > end) return false
  return true
}
