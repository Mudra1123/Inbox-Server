import { supabase } from './supabase'

function resolveApiBase() {
  const configured = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
  if (
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    /^http:\/\/(localhost|127\.0\.0\.1):4000\/api$/i.test(configured) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
  ) {
    return '/api'
  }
  return configured
}

const API_BASE = resolveApiBase()

let unauthorizedHandler = null
let activeRefreshPromise = null

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null
}

async function refreshAccessTokenOnce() {
  if (!supabase?.auth?.refreshSession) return null
  if (!activeRefreshPromise) {
    activeRefreshPromise = supabase.auth
      .refreshSession()
      .then(({ data, error }) => (error ? null : data?.session?.access_token || null))
      .catch(() => null)
      .finally(() => {
        activeRefreshPromise = null
      })
  }
  return activeRefreshPromise
}

async function getAccessToken() {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  const session = data?.session || null
  if (!session?.access_token) return null
  const expiresAtMs = session.expires_at ? Number(session.expires_at) * 1000 : null
  if (expiresAtMs && expiresAtMs <= Date.now() + 30_000) {
    const refreshed = await refreshAccessTokenOnce()
    if (refreshed) return refreshed
  }
  return session.access_token
}

async function request(path, { method = 'GET', body, isFormData = false } = {}) {
  const sendWithToken = (token) => {
    const headers = {}
    if (token) headers.Authorization = `Bearer ${token}`
    if (!isFormData && body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    return fetch(`${API_BASE}${path}`, {
      method,
      cache: 'no-store',
      headers,
      body: isFormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  let token = await getAccessToken()
  let response = await sendWithToken(token)

  if (response.status === 401) {
    const refreshedToken = await refreshAccessTokenOnce()
    if (refreshedToken && refreshedToken !== token) {
      token = refreshedToken
      response = await sendWithToken(token)
    }
  }

  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore non-json error response
    }
    const err = new Error(payload?.error || `Request failed (${response.status})`)
    err.status = response.status
    err.details = payload?.details
    err.code = payload?.details?.code || payload?.code || null
    if (response.status === 401 && unauthorizedHandler && path !== '/auth/me') {
      unauthorizedHandler(err.message)
    }
    throw err
  }

  return response.json()
}

export async function downloadReportFile({ reportType, format, filename, params = {} }) {
  const token = await getAccessToken()
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  const qs = new URLSearchParams(
    Object.entries({ reportType, format, ...params }).filter(([, v]) => v !== undefined && v !== null && v !== '')
  ).toString()
  const response = await fetch(`${API_BASE}/reports/export?${qs}`, { headers })
  if (!response.ok) {
    let payload = null
    try {
      payload = await response.json()
    } catch {
      // ignore
    }
    throw new Error(payload?.error || `Export failed (${response.status})`)
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename || `${reportType}.${format}`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export const api = {
  health: () => request('/health'),
  loginWithIdentifier: async ({ identifier, password }) => {
    const response = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const err = new Error(payload?.error || `Authentication failed (${response.status})`)
      err.status = response.status
      err.details = payload?.details
      throw err
    }
    return payload
  },
  completePasswordSetup: async ({ token, password, confirm_password }) => {
    const response = await fetch(`${API_BASE}/auth/complete-setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password, confirm_password }),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const err = new Error(payload?.error || `Setup failed (${response.status})`)
      err.status = response.status
      err.details = payload?.details
      throw err
    }
    return payload
  },
  changeOwnPassword: (data) => request('/auth/change-password', { method: 'POST', body: data }),
  getOwnProfile: () => request('/profile'),
  updateOwnProfile: (data) => request('/profile', { method: 'PATCH', body: data }),
  me: () => request('/auth/me'),
  getUsers: () => request('/users'),
  createUser: (data) => request('/users', { method: 'POST', body: data }),
  updateUser: (id, data) => request(`/users/${id}`, { method: 'PUT', body: data }),
  deleteUser: (id) => request(`/users/${id}`, { method: 'DELETE' }),
  retryWelcomeEmail: (id) => request(`/users/${id}/welcome-email/retry`, { method: 'POST' }),

  getClients: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/clients${qs ? `?${qs}` : ''}`)
  },
  getClient: (id) => request(`/clients/${id}`),
  createClient: (data) => request('/clients', { method: 'POST', body: data }),
  updateClient: (id, data) => request(`/clients/${id}`, { method: 'PUT', body: data }),
  deleteClient: (id) => request(`/clients/${id}`, { method: 'DELETE' }),
  matchClientByEmail: (email) => request('/clients/match-email', { method: 'POST', body: { email } }),

  getLeads: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/leads${qs ? `?${qs}` : ''}`)
  },
  createLead: (data) => request('/leads', { method: 'POST', body: data }),
  updateLead: (id, data) => request(`/leads/${id}`, { method: 'PUT', body: data }),
  convertLead: (id) => request(`/leads/${id}/convert`, { method: 'POST' }),
  deleteLead: (id) => request(`/leads/${id}`, { method: 'DELETE' }),

  getProjects: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/projects${qs ? `?${qs}` : ''}`)
  },
  getProject: (id) => request(`/projects/${id}`),
  createProject: (data) => request('/projects', { method: 'POST', body: data }),
  updateProject: (id, data) => request(`/projects/${id}`, { method: 'PUT', body: data }),
  deleteProject: (id) => request(`/projects/${id}`, { method: 'DELETE' }),
  addProjectUpdate: (id, data) => request(`/projects/${id}/updates`, { method: 'POST', body: data }),
  getProjectUpdates: () => request('/project-updates'),
  uploadProjectDocument: (id, file, notes) => {
    const formData = new FormData()
    formData.append('file', file)
    if (notes) formData.append('notes', notes)
    return request(`/projects/${id}/documents`, { method: 'POST', body: formData, isFormData: true })
  },
  getDocumentDownloadUrl: (projectId, docId) => request(`/projects/${projectId}/documents/${docId}/download`),
  deleteProjectDocument: (projectId, docId) => request(`/projects/${projectId}/documents/${docId}`, { method: 'DELETE' }),
  linkProjectConversation: (projectId, conversation_id, notes) =>
    request(`/projects/${projectId}/email-links`, { method: 'POST', body: { conversation_id, notes } }),
  unlinkProjectConversation: (projectId, conversationId) =>
    request(`/projects/${projectId}/email-links/${conversationId}`, { method: 'DELETE' }),

  getCommunications: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/communications${qs ? `?${qs}` : ''}`)
  },
  createCommunication: (data) => request('/communications', { method: 'POST', body: data }),
  updateCommunication: (id, data) => request(`/communications/${id}`, { method: 'PUT', body: data }),

  getFollowUps: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/follow-ups${qs ? `?${qs}` : ''}`)
  },
  createFollowUp: (data) => request('/follow-ups', { method: 'POST', body: data }),
  updateFollowUp: (id, data) => request(`/follow-ups/${id}`, { method: 'PUT', body: data }),

  getConversations: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/conversations${qs ? `?${qs}` : ''}`)
  },
  getConversation: (id) => request(`/conversations/${id}`),
  linkConversationToProject: (id, project_id, notes) =>
    request(`/conversations/${id}/link-project`, { method: 'POST', body: { project_id, notes } }),
  getEmails: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/emails${qs ? `?${qs}` : ''}`)
  },
  getEmail: (id) => request(`/emails/${id}`),
  getEmailAttachmentDownloadUrl: (emailId, attachmentId) =>
    request(`/emails/${emailId}/attachments/${attachmentId}/download`),
  matchEmailToClient: (id, client_id) =>
    request(`/emails/${id}/match-client`, { method: 'POST', body: { client_id } }),
  getEmailSyncHistory: () => request('/email-sync-history'),

  getGmailStatus: () => request('/gmail/status'),
  startGmailOAuth: () => request('/gmail/oauth/start', { method: 'POST' }),
  disconnectGmail: () => request('/gmail/disconnect', { method: 'POST' }),
  startHistoricalGmailImport: (data) => request('/gmail/import', { method: 'POST', body: data }),
  retryGmailImport: (id) => request(`/gmail/import/${id}/retry`, { method: 'POST' }),
  resetGmailSyncLock: () => request('/gmail/sync/reset', { method: 'POST' }),

  getDashboardReport: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/reports/dashboard${qs ? `?${qs}` : ''}`)
  },
  getMonthlyReport: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/reports/monthly${qs ? `?${qs}` : ''}`)
  },
  getClientReport: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/reports/clients${qs ? `?${qs}` : ''}`)
  },
  getProjectReport: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/reports/projects${qs ? `?${qs}` : ''}`)
  },
  getActivityLogs: () => request('/activity-logs'),

  // Internal Company Mail (@tejaskpai.com)
  getMailOverview: () => request('/mail/mailbox'),
  getMailDirectory: (search = '') => {
    const qs = search ? `?search=${encodeURIComponent(search)}` : ''
    return request(`/mail/directory${qs}`)
  },
  getMailMessages: (params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== '')
    ).toString()
    return request(`/mail/messages${qs ? `?${qs}` : ''}`)
  },
  getMailMessageDetail: (id) => request(`/mail/messages/${id}`),
  createMailDraft: (data) => request('/mail/drafts', { method: 'POST', body: data }),
  updateMailDraft: (id, data) => request(`/mail/drafts/${id}`, { method: 'PUT', body: data }),
  deleteMailDraft: (id) => request(`/mail/drafts/${id}`, { method: 'DELETE' }),
  sendInternalMail: (data, { idempotencyKey } = {}) =>
    request('/mail/messages/send', {
      method: 'POST',
      body: idempotencyKey ? { ...data, client_request_id: idempotencyKey } : data,
    }),
  updateMailItemState: (id, data) => request(`/mail/messages/${id}/state`, { method: 'PATCH', body: data }),
  deleteMailItem: (id) => request(`/mail/messages/${id}`, { method: 'DELETE' }),
  prepareMailAttachmentUpload: (draftId, data) =>
    request(`/mail/drafts/${draftId}/attachments/prepare`, { method: 'POST', body: data }),
  finalizeMailAttachmentUpload: (draftId, data) =>
    request(`/mail/drafts/${draftId}/attachments/finalize`, { method: 'POST', body: data }),
  uploadSmallMailAttachment: (draftId, file) => {
    const formData = new FormData()
    formData.append('file', file)
    return request(`/mail/drafts/${draftId}/attachments`, {
      method: 'POST',
      body: formData,
      isFormData: true,
    })
  },
  uploadLargeMailAttachmentDirect: async ({ storage_bucket, storage_path, signed_url, token, file }) => {
    if (supabase?.storage && token) {
      const { error } = await supabase.storage
        .from(storage_bucket)
        .uploadToSignedUrl(storage_path, token, file, {
          contentType: file.type || 'application/octet-stream',
        })
      if (error) throw new Error(error.message || 'Failed to upload file to storage.')
      return
    }
    const res = await fetch(signed_url, {
      method: 'PUT',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    })
    if (!res.ok) throw new Error(`Direct storage upload failed (${res.status})`)
  },
  deleteMailAttachment: (draftId, attachmentId) =>
    request(`/mail/drafts/${draftId}/attachments/${attachmentId}`, { method: 'DELETE' }),
  getMailAttachmentDownloadUrl: (attachmentId) => request(`/mail/attachments/${attachmentId}/download`),

  // Admin Mail Server Manager
  getAdminMailOverview: () => request('/mail/admin/overview'),
  provisionAdminMailbox: (data) => request('/mail/admin/mailboxes', { method: 'POST', body: data }),
  updateAdminMailboxStatus: (id, status) =>
    request(`/mail/admin/mailboxes/${id}/status`, { method: 'PATCH', body: { status } }),
  updateAdminMailboxQuota: (id, quota_bytes) =>
    request(`/mail/admin/mailboxes/${id}/quota`, { method: 'PATCH', body: { quota_bytes } }),
  runAdminMailCleanup: (data = {}) => request('/mail/admin/cleanup', { method: 'POST', body: data }),
}
