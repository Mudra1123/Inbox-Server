import { supabase } from './supabase'

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')

async function getAccessToken() {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data?.session?.access_token || null
}

async function request(path, { method = 'GET', body, isFormData = false } = {}) {
  const token = await getAccessToken()
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (!isFormData && body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: isFormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
  })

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
    throw err
  }

  return response.json()
}

export async function downloadReportFile({ reportType, format, filename }) {
  const token = await getAccessToken()
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  const response = await fetch(
    `${API_BASE}/reports/export?reportType=${encodeURIComponent(reportType)}&format=${encodeURIComponent(format)}`,
    { headers }
  )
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
  me: () => request('/auth/me'),
  getUsers: () => request('/users'),
  createUser: (data) => request('/users', { method: 'POST', body: data }),
  updateUser: (id, data) => request(`/users/${id}`, { method: 'PUT', body: data }),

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

  getDashboardReport: () => request('/reports/dashboard'),
  getMonthlyReport: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()
    return request(`/reports/monthly${qs ? `?${qs}` : ''}`)
  },
  getClientReport: () => request('/reports/clients'),
  getProjectReport: () => request('/reports/projects'),
  getActivityLogs: () => request('/activity-logs'),
}
