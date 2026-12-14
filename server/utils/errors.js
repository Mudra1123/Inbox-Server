export class HttpError extends Error {
  constructor(status, message, details = undefined) {
    super(message)
    this.status = status
    this.details = details
  }
}

export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
}

export function mapSupabaseError(error, fallbackMessage = 'Database operation failed') {
  if (!error) return new HttpError(500, fallbackMessage)
  if (error instanceof HttpError) return error
  const code = error.code || ''
  if (code === '23505') {
    return new HttpError(409, error.message || 'A duplicate record with this unique value already exists.', { code })
  }
  if (code === '23503') {
    return new HttpError(
      409,
      'This record has related historical business records and cannot be deleted. Archive or update its status instead.',
      { code }
    )
  }
  if (code === '22P02') {
    return new HttpError(400, 'Invalid identifier or field format.', { code })
  }
  if (code === 'PGRST116') {
    return new HttpError(404, 'Record not found.', { code })
  }
  return new HttpError(400, error.message || fallbackMessage, { code })
}
