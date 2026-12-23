import { useEffect, useState } from 'react'
import {
  AlertCircle, Archive, BarChart3, BriefcaseBusiness, CalendarDays, ChevronLeft, ChevronRight, Download, Edit3, FileText, Inbox,
  KeyRound, Link2, Mail, Paperclip, Plus, RefreshCw, Search, Send, Server, ShieldCheck, Star, Tag, Trash2, UserPlus, Users, X,
} from 'lucide-react'
import { api } from '../lib/api'
import { PasswordInput } from './PasswordInput'
import { ProfileSettingsView } from './ProfileSettingsView'
import { GmailIntegrationPanel, getGmailStatusSummary } from './GmailIntegrationPanel'
import { formatPortalDateTime, formatPortalSmartDate } from '../utils/dateFormat'
import {
  buildCompanyEmailFromLocalPart,
  COMPANY_MAIL_DOMAIN,
  extractCompanyEmailLocalPart,
  sanitizeCompanyEmailLocalPartInput,
} from './mail/mailUtils'

const dateLabel = (value) => formatPortalSmartDate(value)

const dateTimeLabel = (value) => formatPortalDateTime(value)

export function InboxPage({ clients = [], projects = [], currentUser, gmailStatus, query, onOpenSettings, notify }) {
  const [folder, setFolder] = useState('Inbox')
  const [clientFilter, setClientFilter] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ emails: [], total: 0, page: 1, total_pages: 1, unmatched_count: 0 })
  const [loading, setLoading] = useState(false)
  const [selectedEmailId, setSelectedEmailId] = useState(null)

  const isAdmin = currentUser?.role === 'admin'
  const folders = [
    { label: 'Inbox', icon: Inbox },
    { label: 'Sent', icon: Send },
    { label: 'Drafts', icon: FileText },
    { label: 'Starred', icon: Star },
    { label: 'Important', icon: Tag },
    { label: 'Archived', icon: Archive },
    ...(isAdmin ? [{ label: 'Unmatched', icon: AlertCircle, count: data.unmatched_count || null }] : []),
  ]

  const fetchEmails = async () => {
    setLoading(true)
    try {
      const res = await api.getEmails({
        folder,
        client_id: clientFilter,
        search: query,
        page,
        limit: 20,
      })
      setData(res)
    } catch (err) {
      notify(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setPage(1)
  }, [folder, clientFilter, query])

  useEffect(() => {
    fetchEmails()
  }, [folder, clientFilter, query, page])

  const listed = data.emails || []
  const gmailSummary = getGmailStatusSummary(gmailStatus)
  const connStatus = gmailSummary.badge

  if (!isAdmin) {
    return (
      <div className="panel empty-state" style={{ padding: 36 }}>
        <ShieldCheck size={24} />
        <strong>Administrator access required</strong>
        <span>Workspace settings, Gmail integration, team access management, and security logs are restricted to administrators.</span>
      </div>
    )
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">READ-ONLY COMPANY EMAIL</div>
          <h1>Email inbox</h1>
          <p>Read-only synchronized company emails, client matching, and project linking. Sending and deletion are disabled.</p>
        </div>
        <div className="heading-actions">
          <select className="filter-select" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} aria-label="Filter emails by client">
            <option value="">All clients</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </select>
          {isAdmin && (
            <button className="button button-primary" onClick={onOpenSettings}>
              <Link2 size={15} /> {gmailSummary.sidebarAction}
            </button>
          )}
        </div>
      </div>

      <div className="inbox-layout panel">
        <aside className="inbox-folders">
          <div className="folder-heading">MAILBOX</div>
          {folders.map(({ label, icon: Icon, count }) => (
            <button
              key={label}
              onClick={() => setFolder(label)}
              className={`folder-item ${folder === label ? 'folder-active' : ''}`}
            >
              <Icon size={16} />
              <span>{label}</span>
              {count ? <b>{count}</b> : null}
            </button>
          ))}
          <div className="folder-note">
            <span className="folder-note-dot" />
            {gmailSummary.sidebarTitle}
            <small>Read-only mode</small>
          </div>
        </aside>

        <div className="email-list-panel">
          <div className="email-list-toolbar">
            <div>
              <h2>{folder}</h2>
              <span>{loading ? 'Loading...' : `${data.total} messages · Page ${data.page} of ${data.total_pages}`}</span>
            </div>
          </div>
          <div className="email-list">
            {listed.length ? listed.map((email) => (
              <button key={email.id} className={`email-row ${email.is_unread ? 'email-unread' : ''}`} onClick={() => setSelectedEmailId(email.id)}>
                <div className="avatar avatar-blue">{(email.from_name || email.from_email || 'EM').slice(0, 2).toUpperCase()}</div>
                <div className="email-row-main">
                  <div className="email-row-top">
                    <strong>
                      {email.direction === 'outgoing'
                        ? `${email.from_name || email.from_email} → ${email.client?.name || (email.to_emails || [])[0] || 'Client'}`
                        : (email.client?.company_name || email.from_name || email.from_email)}
                      {email.client?.is_demo && <span className="demo-badge">DEMO</span>}
                      {!email.client_id && <span className="demo-badge">UNMATCHED</span>}
                    </strong>
                    <time>{dateLabel(email.sent_at)}</time>
                  </div>
                  <div className="email-subject">{email.subject}</div>
                  <div className="email-preview">{email.snippet}</div>
                </div>
                {(email.attachments || []).length > 0 && <Paperclip className="email-clip" size={14} />}
                {email.is_starred && <Star className="email-star" size={15} fill="currentColor" />}
              </button>
            )) : (
              <div className="empty-state" style={{ padding: 30, textAlign: 'center' }}>
                <Mail size={24} />
                <strong>{folder === 'Unmatched' ? 'No unmatched emails' : 'No synced Gmail messages yet'}</strong>
                <span>
                  {gmailSummary.isConnected
                    ? 'No messages matched the current folder or search filter.'
                    : gmailSummary.sidebarMessage}
                </span>
              </div>
            )}
          </div>
          <div className="list-pagination">
            <span>Showing {listed.length} of {data.total}</span>
            <div>
              <button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <ChevronLeft size={16} />
              </button>
              <button aria-label="Next page" disabled={page >= data.total_pages} onClick={() => setPage((p) => p + 1)}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </div>

        <div className="inbox-info">
          <div className="info-lock"><ShieldCheck size={19} /></div>
          <h3>Read-only Gmail<br />archive & matching.</h3>
          <p>Supports Inbox/Sent views, CC/BCC metadata, client matching, project linking, and unmatched email resolution without send/delete risk.</p>
          <div className="info-meta">
            <span><i /> Status: {connStatus}</span>
            <span>Access: Read-only</span>
          </div>
        </div>
      </div>

      {selectedEmailId && (
        <EmailDetailDrawer
          emailId={selectedEmailId}
          currentUser={currentUser}
          clients={clients}
          projects={projects}
          onClose={() => setSelectedEmailId(null)}
          onUpdated={fetchEmails}
          notify={notify}
        />
      )}
    </>
  )
}

function EmailDetailDrawer({ emailId, currentUser, clients, projects, onClose, onUpdated, notify }) {
  const isAdmin = currentUser?.role === 'admin'
  const [detail, setDetail] = useState(null)
  const [selectedClientId, setSelectedClientId] = useState('')
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    try {
      const res = await api.getEmail(emailId)
      setDetail(res)
      setSelectedClientId(res.email?.client_id || '')
    } catch (err) {
      notify(err.message)
    }
  }

  useEffect(() => {
    load()
  }, [emailId])

  const handleMatchClient = async () => {
    if (!selectedClientId) return
    setBusy(true)
    try {
      await api.matchEmailToClient(emailId, selectedClientId)
      notify('Email matched to client')
      await load()
      if (onUpdated) await onUpdated()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleLinkProject = async () => {
    if (!selectedProjectId || !detail?.email?.conversation_id) return
    setBusy(true)
    try {
      await api.linkConversationToProject(detail.email.conversation_id, selectedProjectId)
      setSelectedProjectId('')
      notify('Email thread linked to project')
      await load()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleDownloadAttachment = async (attId) => {
    try {
      const res = await api.getEmailAttachmentDownloadUrl(emailId, attId)
      window.open(res.signed_url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      notify(err.message)
    }
  }

  const em = detail?.email

  if (!isAdmin) {
    return (
      <div className="panel empty-state" style={{ padding: 36 }}>
        <ShieldCheck size={24} />
        <strong>Administrator access required</strong>
        <span>Workspace settings, Gmail integration, team access management, and security logs are restricted to administrators.</span>
      </div>
    )
  }

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="email-drawer">
        <div className="drawer-toolbar">
          <span className="eyebrow">READ-ONLY EMAIL DETAIL</span>
          <button className="icon-button" aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        {!em ? (
          <div className="empty-state">Loading email details...</div>
        ) : (
          <div className="drawer-message">
            <div className="message-label">
              <span className="demo-tag">{em.direction?.toUpperCase()} · {em.folder}{em.client?.is_demo ? ' · DEMO' : ''}</span>
              <span className="message-thread">{em.gmail_message_id || (em.client?.is_demo ? `Local demo message · ${em.id}` : em.id)}</span>
            </div>
            <h2>{em.subject}</h2>
            <div className="message-sender">
              <div className="avatar avatar-blue">{(em.from_name || em.from_email || 'EM').slice(0, 2).toUpperCase()}</div>
              <div>
                <strong>{em.from_name || em.from_email}</strong>
                <span>{em.from_email}</span>
              </div>
              <time>{dateTimeLabel(em.sent_at)}</time>
            </div>

            <div className="message-details">
              <span><b>To</b> {(em.to_emails || []).join(', ') || '—'}</span>
              {(em.cc_emails || []).length > 0 && <span><b>CC</b> {em.cc_emails.join(', ')}</span>}
              {(em.bcc_emails || []).length > 0 && <span><b>BCC</b> {em.bcc_emails.join(', ')}</span>}
              <span><b>Client</b> {em.client ? `${em.client.company_name} (${em.client.client_code})` : 'Unmatched'}</span>
            </div>

            <div className="message-body">{em.body_text || em.snippet || '(Empty message body)'}</div>

            {(em.attachments || []).length > 0 && (
              <div className="message-attachments">
                <strong><Paperclip size={14} /> {em.attachments.length} attachment(s)</strong>
                {em.attachments.map((att) => (
                  <div key={att.id} className="client-project-row">
                    <div>
                      <strong>{att.file_name}</strong>
                      <span>{att.mime_type || 'file'} · {att.size_bytes ? `${Math.round(att.size_bytes / 1024)} KB` : '—'}</span>
                    </div>
                    <button type="button" className="button button-secondary btn-xs" onClick={() => handleDownloadAttachment(att.id)}>
                      <Download size={12} /> Download
                    </button>
                  </div>
                ))}
              </div>
            )}

            {currentUser?.role === 'admin' && (
              <div className="drawer-subpanel">
                <h3>Client matching</h3>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select className="filter-select" style={{ flex: 1 }} value={selectedClientId} onChange={(e) => setSelectedClientId(e.target.value)}>
                    <option value="">Select client to match...</option>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name} ({c.email})</option>)}
                  </select>
                  <button className="button button-secondary btn-xs" disabled={busy || !selectedClientId} onClick={handleMatchClient}>
                    Save match
                  </button>
                </div>
              </div>
            )}

            <div className="drawer-subpanel">
              <h3>Link email thread to project</h3>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <select className="filter-select" style={{ flex: 1 }} value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
                  <option value="">Select project...</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}
                </select>
                <button className="button button-secondary btn-xs" disabled={busy || !selectedProjectId} onClick={handleLinkProject}>
                  <Link2 size={12} /> Link
                </button>
              </div>
              {(detail.linked_projects || []).map((p) => (
                <div className="client-project-row" key={p.id}>
                  <strong>{p.project_code} — {p.name}</strong>
                  <span className="status-pill status-progress">{p.status}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  )
}

export function ConversationsPage({ projects = [], currentUser, query, notify }) {
  const isAdmin = currentUser?.role === 'admin'
  const [matchedFilter, setMatchedFilter] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ conversations: [], total: 0, page: 1, total_pages: 1 })
  const [selectedConvId, setSelectedConvId] = useState(null)

  const loadConversations = async () => {
    try {
      const res = await api.getConversations({
        matched: matchedFilter,
        search: query,
        page,
        limit: 20,
      })
      setData(res)
    } catch (err) {
      notify(err.message)
    }
  }

  useEffect(() => {
    setPage(1)
  }, [matchedFilter, query])

  useEffect(() => {
    loadConversations()
  }, [matchedFilter, query, page])

  const threads = data.conversations || []

  if (!isAdmin) {
    return (
      <div className="panel empty-state" style={{ padding: 36 }}>
        <ShieldCheck size={24} />
        <strong>Administrator access required</strong>
        <span>Workspace settings, Gmail integration, team access management, and security logs are restricted to administrators.</span>
      </div>
    )
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">EMAIL THREADS</div>
          <h1>Conversations</h1>
          <p>Client email discussions grouped by thread with project links.</p>
        </div>
        <div className="heading-actions">
          <select className="filter-select" value={matchedFilter} onChange={(e) => setMatchedFilter(e.target.value)} aria-label="Filter threads by match status">
            <option value="">All threads</option>
            <option value="true">Matched to client</option>
            {currentUser?.role === 'admin' && <option value="false">Unmatched threads</option>}
          </select>
          <span className="archive-range"><CalendarDays size={15} /> Jan – Jun 2026 & ongoing</span>
        </div>
      </div>

      <div className="conversation-layout">
        <section className="panel conversation-list">
          <div className="conversation-list-heading">
            <div>
              <h2>Synced email threads</h2>
              <span>{data.total} threads · Page {data.page} of {data.total_pages}</span>
            </div>
          </div>
          {threads.length ? threads.map((cv) => (
            <button key={cv.id} className="conversation-card" onClick={() => setSelectedConvId(cv.id)}>
              <div className="avatar avatar-blue">{(cv.client?.company_name || 'TH').slice(0, 2).toUpperCase()}</div>
              <div className="conversation-card-copy">
                <div className="conversation-card-title">
                  <strong>
                    {cv.client?.company_name || cv.client?.name || 'Unmatched sender'}
                    {cv.client?.is_demo && <span className="demo-badge">DEMO</span>}
                    {!cv.client_id && <span className="demo-badge">UNMATCHED</span>}
                  </strong>
                  <time>{dateLabel(cv.last_message_at)}</time>
                </div>
                <span>{cv.subject}</span>
                <small>{cv.snippet || '—'}</small>
                <div className="thread-meta">
                  <span><Mail size={12} /> {cv.gmail_thread_id || (cv.client?.is_demo ? 'Local demo thread' : cv.id)}</span>
                  <span>{cv.message_count} messages</span>
                  {(cv.linked_projects || []).length > 0 && <span>{cv.linked_projects.length} linked project(s)</span>}
                </div>
              </div>
            </button>
          )) : (
            <div className="empty-state" style={{ padding: 30, textAlign: 'center' }}>
              <Mail size={24} />
              <strong>No synced Gmail threads yet</strong>
              <span>Threads will appear automatically once the official company Gmail account is connected and imported.</span>
            </div>
          )}
          <div className="list-pagination">
            <span>Showing {threads.length} of {data.total}</span>
            <div>
              <button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <ChevronLeft size={16} />
              </button>
              <button aria-label="Next page" disabled={page >= data.total_pages} onClick={() => setPage((p) => p + 1)}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </section>

        <aside className="panel conversation-aside">
          <div className="aside-icon"><ShieldCheck size={19} /></div>
          <h3>Deduplicated client<br />email matching.</h3>
          <p>Incoming email threads are automatically matched to client email addresses without creating duplicate records.</p>
          <div className="thread-footnote">Read-Only Email Archive</div>
        </aside>
      </div>

      {selectedConvId && (
        <ConversationDrawer
          conversationId={selectedConvId}
          currentUser={currentUser}
          projects={projects}
          onClose={() => setSelectedConvId(null)}
          onLinked={loadConversations}
          notify={notify}
        />
      )}
    </>
  )
}

function ConversationDrawer({ conversationId, currentUser, projects, onClose, onLinked, notify }) {
  const isAdmin = currentUser?.role === 'admin'
  const [detail, setDetail] = useState(null)
  const [projectId, setProjectId] = useState('')

  const load = async () => {
    try {
      const res = await api.getConversation(conversationId)
      setDetail(res)
    } catch (err) {
      notify(err.message)
    }
  }

  useEffect(() => {
    load()
  }, [conversationId])

  const handleLink = async () => {
    if (!projectId) return
    try {
      await api.linkConversationToProject(conversationId, projectId)
      setProjectId('')
      notify('Conversation linked to project')
      await load()
      if (onLinked) await onLinked()
    } catch (err) {
      notify(err.message)
    }
  }

  if (!isAdmin) {
    return (
      <div className="panel empty-state" style={{ padding: 36 }}>
        <ShieldCheck size={24} />
        <strong>Administrator access required</strong>
        <span>Workspace settings, Gmail integration, team access management, and security logs are restricted to administrators.</span>
      </div>
    )
  }

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="email-drawer">
        <div className="drawer-toolbar">
          <span className="eyebrow">CONVERSATION THREAD</span>
          <button className="icon-button" onClick={onClose}><X size={18} /></button>
        </div>
        {!detail ? (
          <div className="empty-state">Loading thread...</div>
        ) : (
          <div className="drawer-message">
            <h2>{detail.conversation?.subject}</h2>
            <p className="muted-empty" style={{ marginBottom: 14 }}>
              Client: {detail.conversation?.client?.company_name || 'Unmatched'} · {(detail.emails || []).length} message(s)
            </p>
            <div className="drawer-subpanel" style={{ marginBottom: 14 }}>
              <h3>Link thread to project</h3>
              <div style={{ display: 'flex', gap: 8 }}>
                <select className="filter-select" style={{ flex: 1 }} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">Select project...</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}
                </select>
                <button className="button button-secondary btn-xs" disabled={!projectId} onClick={handleLink}>Link</button>
              </div>
            </div>
            {(detail.emails || []).map((em) => (
              <div key={em.id} className="drawer-subpanel">
                <div className="email-row-top">
                  <strong>
                    {em.from_name || em.from_email}
                    {em.from_email && <span className="muted-empty" style={{ fontWeight: 400 }}> ({em.from_email})</span>}
                  </strong>
                  <time>{dateTimeLabel(em.sent_at)}</time>
                </div>
                <div className="muted-empty" style={{ fontSize: 12, marginTop: 2 }}>
                  {em.direction === 'outgoing' ? 'Sent' : 'Incoming'} · To: {(em.to_emails || []).join(', ') || '—'}
                </div>
                <div className="message-body" style={{ minHeight: 'auto', marginTop: 8 }}>{em.body_text || em.snippet}</div>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  )
}

export function SettingsPage({
  currentUser,
  users = [],
  clients = [],
  projects = [],
  mailOverview = null,
  adminMailboxes = [],
  gmailStatus,
  gmailCallbackNotice,
  onRefreshUsers,
  onRefreshGmail,
  onOpenPage,
  onOpenMailManager,
  onProfileUpdated,
  notify,
  activeTab,
  onTabChange,
}) {
  const visibleTabs = ['General', 'Email integration', 'Team & access', 'Security', 'My account']
  const [localTab, setLocalTab] = useState(activeTab || 'General')
  const tab = activeTab !== undefined ? activeTab : localTab
  const setTab = (nextTab) => {
    setLocalTab(nextTab)
    if (onTabChange) onTabChange(nextTab)
  }
  const [syncHistory, setSyncHistory] = useState([])
  const [activityLogs, setActivityLogs] = useState([])
  const [logsBusy, setLogsBusy] = useState(false)
  const [logSearch, setLogSearch] = useState('')
  const [logCategory, setLogCategory] = useState('All')
  const [teamSearch, setTeamSearch] = useState('')
  const [teamStatusFilter, setTeamStatusFilter] = useState('All')
  const [matchEmail, setMatchEmail] = useState('')
  const [matchResult, setMatchResult] = useState(null)
  const isAdmin = currentUser?.role === 'admin'
  const [newUser, setNewUser] = useState({ full_name: '', portal_id: '', personal_email: '', email: '', password: '', job_title: '', is_active: false })
  const [creating, setCreating] = useState(false)
  const [editUserTarget, setEditUserTarget] = useState(null)
  const [editUserForm, setEditUserForm] = useState({ full_name: '', portal_id: '', personal_email: '', email: '', job_title: '', is_active: true, password: '' })
  const [deleteUserTarget, setDeleteUserTarget] = useState(null)
  const [deleteUserError, setDeleteUserError] = useState('')
  const [userBusy, setUserBusy] = useState(false)

  const refreshSyncHistory = () => {
    api.getEmailSyncHistory().then((res) => setSyncHistory(res.sync_history || [])).catch(() => {})
  }

  const refreshAuditLogs = () => {
    setLogsBusy(true)
    api.getActivityLogs()
      .then((res) => setActivityLogs(res.activity_logs || []))
      .catch((err) => notify?.(err?.message || 'Unable to load activity logs.'))
      .finally(() => setLogsBusy(false))
  }

  useEffect(() => {
    if (tab === 'Email integration') {
      refreshSyncHistory()
    }
    if (tab === 'Security') {
      refreshAuditLogs()
    }
  }, [tab])

  const handleCreateUser = async (e) => {
    e.preventDefault()
    const built = buildCompanyEmailFromLocalPart(newUser.email, COMPANY_MAIL_DOMAIN)
    if (!built.valid) {
      notify(built.error)
      return
    }
    setCreating(true)
    try {
      const payload = {
        full_name: newUser.full_name.trim(),
        email: built.email,
        job_title: newUser.job_title.trim() || null,
        is_active: Boolean(newUser.is_active),
      }
      if (newUser.portal_id.trim()) payload.portal_id = newUser.portal_id.trim().toLowerCase()
      if (newUser.personal_email.trim()) payload.personal_email = newUser.personal_email.trim().toLowerCase()
      if (newUser.password) payload.password = newUser.password
      await api.createUser(payload)
      notify(`Created workspace account for ${newUser.full_name}`)
      setNewUser({ full_name: '', portal_id: '', personal_email: '', email: '', password: '', job_title: '', is_active: false })
      await onRefreshUsers()
    } catch (err) {
      notify(err.message)
    } finally {
      setCreating(false)
    }
  }

  const handleSaveUserEdit = async (e) => {
    e.preventDefault()
    if (!editUserTarget) return
    const origEmail = String(editUserTarget.email || '').trim().toLowerCase()
    const rawLocal = editUserForm.email.trim()
    let nextEmail = origEmail
    if (rawLocal) {
      const built = buildCompanyEmailFromLocalPart(rawLocal, COMPANY_MAIL_DOMAIN)
      if (!built.valid) {
        notify(built.error)
        return
      }
      nextEmail = built.email
    } else if (origEmail.endsWith(`@${COMPANY_MAIL_DOMAIN}`)) {
      notify('Company email username is required.')
      return
    }
    setUserBusy(true)
    try {
      const payload = {
        full_name: editUserForm.full_name.trim(),
        job_title: editUserForm.job_title.trim() || null,
      }
      if (editUserForm.portal_id.trim()) {
        payload.portal_id = editUserForm.portal_id.trim().toLowerCase()
      }
      if (editUserForm.personal_email.trim()) {
        payload.personal_email = editUserForm.personal_email.trim().toLowerCase()
      }
      if (nextEmail && nextEmail !== origEmail) {
        payload.email = nextEmail
      }
      if (editUserTarget.id !== currentUser?.id) {
        payload.is_active = Boolean(editUserForm.is_active)
      }
      if (editUserForm.password) {
        payload.password = editUserForm.password
      }
      await api.updateUser(editUserTarget.id, payload)
      notify(`Updated employee details for ${payload.full_name}`)
      setEditUserTarget(null)
      await onRefreshUsers()
    } catch (err) {
      notify(err.message || 'Unable to update employee details')
    } finally {
      setUserBusy(false)
    }
  }

  const handleConfirmDeleteUser = async () => {
    if (!deleteUserTarget) return
    setDeleteUserError('')
    setUserBusy(true)
    try {
      await api.deleteUser(deleteUserTarget.id)
      notify(`Deleted account for ${deleteUserTarget.full_name}`)
      setDeleteUserTarget(null)
      await onRefreshUsers()
    } catch (err) {
      const msg = err.message || 'Unable to delete account'
      setDeleteUserError(msg)
      notify(msg)
    } finally {
      setUserBusy(false)
    }
  }

  const handleDeactivateUserFromDelete = async () => {
    if (!deleteUserTarget) return
    setDeleteUserError('')
    setUserBusy(true)
    try {
      await api.updateUser(deleteUserTarget.id, { is_active: false })
      notify(`${deleteUserTarget.full_name} deactivated safely (historical records preserved)`)
      setDeleteUserTarget(null)
      await onRefreshUsers()
    } catch (err) {
      const msg = err.message || 'Unable to deactivate account'
      setDeleteUserError(msg)
      notify(msg)
    } finally {
      setUserBusy(false)
    }
  }

  const handleToggleActive = async (u) => {
    try {
      await api.updateUser(u.id, { is_active: !u.is_active })
      notify(`${u.full_name} ${u.is_active ? 'deactivated' : 'activated'}`)
      await onRefreshUsers()
    } catch (err) {
      notify(err.message)
    }
  }

  const handleTestMatch = async (e) => {
    e.preventDefault()
    try {
      const res = await api.matchClientByEmail(matchEmail)
      setMatchResult(res)
    } catch (err) {
      notify(err.message)
    }
  }

  if (!isAdmin) {
    return (
      <div className="panel empty-state" style={{ padding: 36 }}>
        <ShieldCheck size={24} />
        <strong>Administrator access required</strong>
        <span>Workspace settings, Gmail integration, team access management, and security logs are restricted to administrators.</span>
      </div>
    )
  }

  const activeUsersCount = users.filter((u) => u.is_active).length
  const activeMailboxesCount = adminMailboxes.filter((m) => m.status === 'active').length
  const mailboxByUserId = new Map((adminMailboxes || []).map((mb) => [mb.user_id, mb]))

  const filteredUsers = users.filter((u) => {
    if (teamStatusFilter === 'Active' && !u.is_active) return false
    if (teamStatusFilter === 'Inactive' && u.is_active) return false
    if (teamSearch.trim()) {
      const needle = teamSearch.trim().toLowerCase()
      const hay = [u.full_name, u.email, u.portal_id, u.job_title, u.personal_email, u.role]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(needle)) return false
    }
    return true
  })

  const filteredLogs = activityLogs.filter((log) => {
    const action = String(log.action || '').toLowerCase()
    if (logCategory === 'Auth' && !action.startsWith('auth.') && !action.includes('password')) return false
    if (logCategory === 'Users' && !action.startsWith('user.')) return false
    if (logCategory === 'Mail' && !action.startsWith('mail.')) return false
    if (logCategory === 'Gmail' && !action.startsWith('gmail.')) return false
    if (logCategory === 'CRM' && !/^(client|lead|project|communication|follow_up)\./.test(action)) return false
    if (logSearch.trim()) {
      const needle = logSearch.trim().toLowerCase()
      const hay = [log.action, log.summary, log.actor?.full_name, log.actor_email, log.entity_type]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(needle)) return false
    }
    return true
  })

  const handleExportAuditCsv = () => {
    if (filteredLogs.length === 0) {
      notify?.('No matching activity logs to export.')
      return
    }
    const esc = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`
    const header = ['Timestamp', 'Actor', 'Action', 'Entity Type', 'Summary'].map(esc).join(',')
    const lines = filteredLogs.map((log) =>
      [
        dateTimeLabel(log.created_at),
        log.actor?.full_name || log.actor_email || 'System',
        log.action || '',
        log.entity_type || '',
        log.summary || '',
      ].map(esc).join(',')
    )
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tejaskp-ai-software-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    notify?.(`Exported ${filteredLogs.length} audit log record(s)`)
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PREFERENCES &amp; ADMINISTRATION</div>
          <h1>Settings</h1>
          <p>Workspace configuration, Gmail &amp; mail controls, team access, security audit logs, and personal credentials.</p>
        </div>
        <div className="heading-actions">
          <button
            type="button"
            className="button button-secondary btn-xs"
            onClick={() => (onOpenMailManager ? onOpenMailManager() : onOpenPage?.('Company Mail'))}
          >
            <Server size={14} /> Mail Server Manager
          </button>
          <button type="button" className="button button-primary btn-xs" onClick={() => setTab('My account')}>
            <KeyRound size={14} /> My Account &amp; Password
          </button>
        </div>
      </div>

      <div className="settings-layout">
        <aside className="panel settings-nav">
          {visibleTabs.map((item) => (
            <button
              key={item}
              className={tab === item ? 'settings-active' : ''}
              onClick={() => setTab(item)}
            >
              <span>{item === 'My account' ? 'My account & password' : item}</span>
              {item === 'Email integration' && (
                <span className="settings-disconnected">{getGmailStatusSummary(gmailStatus).badge}</span>
              )}
              {item === 'Team & access' && (
                <span className="settings-disconnected">{activeUsersCount}/{users.length}</span>
              )}
            </button>
          ))}
        </aside>

        <section className="panel settings-content">
          {tab === 'General' && (
            <>
              <h2>Workspace profile</h2>
              <p>Live operational overview and quick administrative shortcuts for TEJASKP AI SOFTWARE.</p>

              <div className="emp-card-details-grid" style={{ marginBottom: 16 }}>
                <div className="emp-detail-item">
                  <span>Active Team Members</span>
                  <strong><Users size={13} style={{ display: 'inline', marginRight: 5 }} />{activeUsersCount} of {users.length} active</strong>
                </div>
                <div className="emp-detail-item">
                  <span>Company Mail Domain</span>
                  <strong><Mail size={13} style={{ display: 'inline', marginRight: 5 }} />@{COMPANY_MAIL_DOMAIN} ({activeMailboxesCount} mailbox(es))</strong>
                </div>
                <div className="emp-detail-item">
                  <span>CRM Portfolio</span>
                  <strong><BriefcaseBusiness size={13} style={{ display: 'inline', marginRight: 5 }} />{clients.length} client(s) · {projects.length} project(s)</strong>
                </div>
                <div className="emp-detail-item">
                  <span>Gmail Connector</span>
                  <strong>{getGmailStatusSummary(gmailStatus).badge} (Read-only archive)</strong>
                </div>
              </div>

              <label>Workspace name<input value="TEJASKP AI SOFTWARE · Company Portal" readOnly /></label>
              <label>Default client country<input value="Canada" readOnly /></label>
              <label>Historical record timeline<input value="All dates & adjustable ranges enabled (no limit)" readOnly /></label>

              <div className="settings-divider" />
              <h3>Quick administration actions</h3>
              <p>Jump straight to workspace management tasks or update your own credentials.</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                <button
                  type="button"
                  className="button button-primary btn-xs"
                  onClick={() => (onOpenMailManager ? onOpenMailManager() : onOpenPage?.('Company Mail'))}
                >
                  <Server size={14} /> Open Mail Server Manager
                </button>
                <button type="button" className="button button-secondary btn-xs" onClick={() => setTab('Team & access')}>
                  <UserPlus size={14} /> Add / Manage Team Access
                </button>
                <button type="button" className="button button-secondary btn-xs" onClick={() => setTab('Email integration')}>
                  <Inbox size={14} /> Manage Gmail Sync
                </button>
                <button type="button" className="button button-secondary btn-xs" onClick={() => setTab('Security')}>
                  <ShieldCheck size={14} /> Review Security Logs
                </button>
                {onOpenPage && (
                  <>
                    <button type="button" className="button button-secondary btn-xs" onClick={() => onOpenPage('Employees')}>
                      <Users size={14} /> Employees Directory
                    </button>
                    <button type="button" className="button button-secondary btn-xs" onClick={() => onOpenPage('Reports')}>
                      <BarChart3 size={14} /> Reports &amp; Exports
                    </button>
                  </>
                )}
                <button type="button" className="button button-secondary btn-xs" onClick={() => setTab('My account')}>
                  <KeyRound size={14} /> Change My Password
                </button>
              </div>

              <div className="demo-note inline-note" style={{ marginTop: 16 }}>
                <ShieldCheck size={14} /> Signed in as <strong>{currentUser?.full_name}</strong> ({currentUser?.email}).
              </div>
            </>
          )}

          {tab === 'Email integration' && (
            <>
              <div className="drawer-subpanel" style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Server size={14} /> Internal Company Mail (@{COMPANY_MAIL_DOMAIN})
                  </strong>
                  <span style={{ fontSize: 12.5, color: '#64748b' }}>
                    {activeMailboxesCount} active provisioned mailbox(es) · Internal routing active
                  </span>
                </div>
                <button
                  type="button"
                  className="button button-secondary btn-xs"
                  onClick={() => (onOpenMailManager ? onOpenMailManager() : onOpenPage?.('Company Mail'))}
                >
                  <Mail size={13} /> Open Mail Server Manager
                </button>
              </div>

              <GmailIntegrationPanel
                gmailStatus={gmailStatus}
                callbackNotice={gmailCallbackNotice}
                onRefresh={onRefreshGmail}
                notify={notify}
              />

              <div className="settings-divider" />
              <h3>Test client-email matching</h3>
              <p>Verify that incoming email addresses match existing Canadian clients without creating duplicates.</p>
              <form onSubmit={handleTestMatch} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxWidth: 520 }}>
                <input
                  type="email"
                  required
                  value={matchEmail}
                  onChange={(e) => setMatchEmail(e.target.value)}
                  placeholder="Enter client email to match..."
                  style={{ flex: 1, minWidth: 220 }}
                />
                <button type="submit" className="button button-secondary">Match client</button>
                {matchResult && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => { setMatchEmail(''); setMatchResult(null) }}
                  >
                    Clear
                  </button>
                )}
              </form>
              {matchResult && (
                <div className="demo-note inline-note">
                  <ShieldCheck size={14} />
                  {matchResult.matched
                    ? `Matched existing client: ${matchResult.client.company_name} (${matchResult.client.client_code})`
                    : 'No existing client found for this email.'}
                </div>
              )}

              <div className="settings-divider" />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h3 style={{ margin: 0 }}>Sync history ({syncHistory.length})</h3>
                <button type="button" className="button button-secondary btn-xs" onClick={refreshSyncHistory}>
                  <RefreshCw size={12} /> Refresh history
                </button>
              </div>
              {syncHistory.length === 0 && <p className="muted-empty" style={{ marginTop: 8 }}>No Gmail sync runs recorded yet.</p>}
            </>
          )}

          {tab === 'Team & access' && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
                <div>
                  <h2 style={{ marginBottom: 2 }}>Team &amp; workspace access</h2>
                  <p style={{ margin: 0 }}>Manage company workspace user accounts, roles, mailbox status, and activation.</p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <label className="global-search" style={{ minWidth: 200 }}>
                    <Search size={14} />
                    <input
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                      placeholder="Filter team members..."
                      aria-label="Search team members"
                    />
                  </label>
                  <select
                    className="filter-select"
                    value={teamStatusFilter}
                    onChange={(e) => setTeamStatusFilter(e.target.value)}
                    aria-label="Filter team by status"
                  >
                    <option value="All">All ({users.length})</option>
                    <option value="Active">Active ({activeUsersCount})</option>
                    <option value="Inactive">Inactive ({users.length - activeUsersCount})</option>
                  </select>
                  {onRefreshUsers && (
                    <button type="button" className="button button-secondary btn-xs" onClick={onRefreshUsers} disabled={userBusy}>
                      <RefreshCw size={12} /> Refresh
                    </button>
                  )}
                </div>
              </div>

              <div className="table-scroll" style={{ marginBottom: 18 }}>
                <table>
                  <thead>
                    <tr>
                      <th>NAME</th>
                      <th>PORTAL ID</th>
                      <th>EMAIL</th>
                      <th>TITLE &amp; MAILBOX</th>
                      <th>STATUS</th>
                      <th>ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((u) => {
                      const mb = mailboxByUserId.get(u.id)
                      return (
                        <tr key={u.id}>
                          <td>
                            <strong>{u.full_name}</strong>
                            <div style={{ fontSize: 11, color: '#64748b', textTransform: 'capitalize' }}>{u.role || 'employee'}</div>
                          </td>
                          <td><code>{u.portal_id || '—'}</code></td>
                          <td>{u.email}</td>
                          <td>
                            <div>{u.job_title || '—'}</div>
                            <div style={{ fontSize: 11, color: '#64748b' }}>
                              {mb ? `${mb.email_address} (${mb.status})` : 'No mailbox provisioned'}
                            </div>
                          </td>
                          <td><span className={`client-status ${u.is_active ? 'client-active' : 'client-inactive'}`}><i />{u.is_active ? 'Active' : 'Inactive'}</span></td>
                          <td>
                            <div className="row-actions">
                              <button
                                type="button"
                                className="button button-secondary btn-xs"
                                disabled={userBusy}
                                onClick={() => {
                                  setEditUserTarget(u)
                                  setEditUserForm({
                                    full_name: u.full_name || '',
                                    portal_id: u.portal_id || '',
                                    personal_email: u.personal_email || '',
                                    email: extractCompanyEmailLocalPart(u.email, COMPANY_MAIL_DOMAIN),
                                    job_title: u.job_title || '',
                                    is_active: Boolean(u.is_active),
                                    password: '',
                                  })
                                }}
                              >
                                <Edit3 size={12} /> Edit
                              </button>
                              <button type="button" className="button button-secondary btn-xs" onClick={() => handleToggleActive(u)} disabled={userBusy || u.id === currentUser?.id}>
                                {u.is_active ? 'Deactivate' : 'Activate'}
                              </button>
                              {isAdmin && u.id !== currentUser?.id && (
                                <button
                                  type="button"
                                  className="button button-secondary btn-xs text-danger"
                                  disabled={userBusy}
                                  onClick={() => {
                                    setDeleteUserError('')
                                    setDeleteUserTarget(u)
                                  }}
                                >
                                  <Trash2 size={12} /> Delete
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                    {filteredUsers.length === 0 && (
                      <tr>
                        <td colSpan={6} className="muted-empty" style={{ textAlign: 'center', padding: 16 }}>
                          No team members matched your filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <form onSubmit={handleCreateUser} className="drawer-subpanel">
                <h3><UserPlus size={14} style={{ display: 'inline', marginRight: 5 }} />Add team member</h3>
                <div className="form-grid" style={{ marginTop: 10 }}>
                  <label>Full name *<input required value={newUser.full_name} onChange={(e) => setNewUser((c) => ({ ...c, full_name: e.target.value }))} /></label>
                  <label>
                    Portal ID
                    <input
                      value={newUser.portal_id}
                      onChange={(e) => setNewUser((c) => ({ ...c, portal_id: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32) }))}
                      placeholder="e.g. john.smith"
                    />
                  </label>
                  <label>
                    Personal email
                    <input
                      type="email"
                      value={newUser.personal_email}
                      onChange={(e) => setNewUser((c) => ({ ...c, personal_email: e.target.value }))}
                      placeholder="personal@example.com"
                    />
                  </label>
                  <label>
                    Company email *
                    <div className="madmin-domain-input-row">
                      <input
                        required
                        type="text"
                        value={newUser.email}
                        onChange={(e) =>
                          setNewUser((c) => ({
                            ...c,
                            email: sanitizeCompanyEmailLocalPartInput(e.target.value, COMPANY_MAIL_DOMAIN),
                          }))
                        }
                        placeholder="username"
                        aria-label="New team member email username"
                      />
                      <span className="madmin-domain-suffix">@{COMPANY_MAIL_DOMAIN}</span>
                    </div>
                  </label>
                  <label>
                    Temporary password *
                    <PasswordInput
                      required
                      minLength={10}
                      value={newUser.password}
                      onChange={(e) => setNewUser((c) => ({ ...c, password: e.target.value }))}
                      placeholder="Min 10 chars (upper, lower, digit)"
                      ariaLabel="Temporary password"
                    />
                  </label>
                  <label>Job title<input value={newUser.job_title} onChange={(e) => setNewUser((c) => ({ ...c, job_title: e.target.value }))} placeholder="e.g. Project Coordinator" /></label>
                  <label className="form-full" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      style={{ width: 16, height: 16 }}
                      checked={newUser.is_active}
                      onChange={(e) => setNewUser((c) => ({ ...c, is_active: e.target.checked }))}
                    />
                    <span>Activate employee account immediately (otherwise remains Inactive until Admin activates it)</span>
                  </label>
                </div>
                <p className="muted-empty" style={{ marginTop: 8 }}>
                  Accounts are always provisioned as Employee and must change their password on first login.
                </p>
                <div style={{ marginTop: 10 }}>
                  <button type="submit" className="button button-primary btn-xs" disabled={creating}>
                    <Plus size={14} /> {creating ? 'Creating...' : 'Create team member'}
                  </button>
                </div>
              </form>

              {editUserTarget && (
                <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-table-user-title">
                  <form className="form-modal" style={{ maxWidth: 460 }} onSubmit={handleSaveUserEdit}>
                    <div className="modal-heading">
                      <div>
                        <h2 id="edit-table-user-title">Edit employee details</h2>
                        <p>Update employee profile details and @{COMPANY_MAIL_DOMAIN} email.</p>
                      </div>
                      <button type="button" className="icon-button" onClick={() => setEditUserTarget(null)} disabled={userBusy}>
                        <X size={18} />
                      </button>
                    </div>
                    <div className="madmin-modal-fields">
                      <label>
                        FULL NAME
                        <input
                          required
                          value={editUserForm.full_name}
                          onChange={(e) => setEditUserForm((f) => ({ ...f, full_name: e.target.value }))}
                        />
                      </label>
                      <label>
                        COMPANY EMAIL
                        <div className="madmin-domain-input-row">
                          <input
                            required={String(editUserTarget.email || '').trim().toLowerCase().endsWith(`@${COMPANY_MAIL_DOMAIN}`)}
                            type="text"
                            value={editUserForm.email}
                            onChange={(e) =>
                              setEditUserForm((f) => ({
                                ...f,
                                email: sanitizeCompanyEmailLocalPartInput(e.target.value, COMPANY_MAIL_DOMAIN),
                              }))
                            }
                            placeholder="username"
                            aria-label="Edit team member email username"
                          />
                          <span className="madmin-domain-suffix">@{COMPANY_MAIL_DOMAIN}</span>
                        </div>
                      </label>
                      <label>
                        JOB TITLE
                        <input
                          value={editUserForm.job_title}
                          onChange={(e) => setEditUserForm((f) => ({ ...f, job_title: e.target.value }))}
                          placeholder="e.g. Project Coordinator"
                        />
                      </label>
                      <label>
                        PORTAL ID
                        <input
                          value={editUserForm.portal_id}
                          onChange={(e) => setEditUserForm((f) => ({ ...f, portal_id: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32) }))}
                          placeholder="e.g. john.smith"
                        />
                      </label>
                      <label>
                        PERSONAL EMAIL
                        <input
                          type="email"
                          value={editUserForm.personal_email}
                          onChange={(e) => setEditUserForm((f) => ({ ...f, personal_email: e.target.value }))}
                          placeholder="personal@example.com"
                        />
                      </label>
                      <label>
                        NEW PASSWORD (OPTIONAL)
                        <PasswordInput
                          minLength={10}
                          value={editUserForm.password}
                          onChange={(e) => setEditUserForm((f) => ({ ...f, password: e.target.value }))}
                          placeholder="Leave blank to keep current password"
                          ariaLabel="New password (optional)"
                        />
                      </label>
                      {editUserTarget.id !== currentUser?.id && (
                        <label>
                          ACCOUNT STATUS
                          <select
                            value={editUserForm.is_active ? 'active' : 'inactive'}
                            onChange={(e) => setEditUserForm((f) => ({ ...f, is_active: e.target.value === 'active' }))}
                          >
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                          </select>
                        </label>
                      )}
                    </div>
                    <div className="modal-footer">
                      <span />
                      <div>
                        <button type="button" className="button button-secondary" onClick={() => setEditUserTarget(null)} disabled={userBusy}>
                          Cancel
                        </button>
                        <button type="submit" className="button button-primary" disabled={userBusy}>
                          {userBusy ? 'Saving...' : 'Save Changes'}
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              )}

              {deleteUserTarget && (
                <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-table-user-title">
                  <div className="form-modal mail-confirm-modal">
                    <div className="modal-heading">
                      <div>
                        <h2 id="delete-table-user-title">Delete user account?</h2>
                        <p>
                          This permanently deletes <strong>{deleteUserTarget.full_name}</strong> ({deleteUserTarget.email}) from workspace authentication and directory access.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => { setDeleteUserTarget(null); setDeleteUserError('') }}
                        disabled={userBusy}
                      >
                        <X size={18} />
                      </button>
                    </div>
                    {deleteUserError && (
                      <div className="cmail-alert-error" role="alert" style={{ marginBottom: 12 }}>
                        <AlertCircle size={15} style={{ flex: 'none' }} />
                        <span>{deleteUserError}</span>
                      </div>
                    )}
                    <div className="modal-footer">
                      <span />
                      <div>
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => { setDeleteUserTarget(null); setDeleteUserError('') }}
                          disabled={userBusy}
                        >
                          Cancel
                        </button>
                        {deleteUserError && deleteUserTarget.is_active && (
                          <button
                            type="button"
                            className="button button-secondary"
                            onClick={handleDeactivateUserFromDelete}
                            disabled={userBusy}
                          >
                            Deactivate Instead
                          </button>
                        )}
                        <button type="button" className="button button-danger" onClick={handleConfirmDeleteUser} disabled={userBusy}>
                          <Trash2 size={14} /> {userBusy ? 'Deleting...' : 'Delete Account'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'Security' && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
                <div>
                  <h2 style={{ marginBottom: 2 }}>Security &amp; activity audit logs</h2>
                  <p style={{ margin: 0 }}>All client, lead, project, mail, auth, and user mutations recorded with actor identity.</p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button type="button" className="button button-secondary btn-xs" onClick={refreshAuditLogs} disabled={logsBusy}>
                    <RefreshCw size={12} className={logsBusy ? 'spin-icon' : ''} /> Refresh Logs
                  </button>
                  <button type="button" className="button button-secondary btn-xs" onClick={handleExportAuditCsv}>
                    <Download size={12} /> Export CSV
                  </button>
                </div>
              </div>

              <div className="demo-note inline-note" style={{ marginBottom: 12 }}>
                <ShieldCheck size={14} /> Workspace access controls enabled · Private document and email storage · Read-only Gmail access protected server-side.
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <label className="global-search" style={{ flex: 1, minWidth: 220 }}>
                  <Search size={14} />
                  <input
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Filter logs by actor, action, or summary..."
                    aria-label="Search security audit logs"
                  />
                </label>
                <select
                  className="filter-select"
                  value={logCategory}
                  onChange={(e) => setLogCategory(e.target.value)}
                  aria-label="Filter logs by category"
                >
                  <option value="All">All categories ({activityLogs.length})</option>
                  <option value="Auth">Auth &amp; Passwords</option>
                  <option value="Users">Users &amp; Access</option>
                  <option value="Mail">Company Mail</option>
                  <option value="CRM">Clients, Leads &amp; Projects</option>
                  <option value="Gmail">Gmail Connector</option>
                </select>
              </div>

              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>DAY, DATE &amp; TIME</th>
                      <th>ACTOR</th>
                      <th>ACTION</th>
                      <th>SUMMARY</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLogs.map((log) => (
                      <tr key={log.id}>
                        <td style={{ whiteSpace: 'nowrap' }}>{dateTimeLabel(log.created_at)}</td>
                        <td>{log.actor?.full_name || log.actor_email || 'System'}</td>
                        <td><code>{log.action}</code></td>
                        <td style={{ whiteSpace: 'normal' }}>{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredLogs.length === 0 && <p className="muted-empty" style={{ padding: 14 }}>No activity logs matched your filter.</p>}
              </div>
            </>
          )}

          {tab === 'My account' && (
            <ProfileSettingsView
              currentUser={currentUser}
              mailOverview={mailOverview}
              onProfileUpdated={onProfileUpdated}
              notify={notify}
              embedded
            />
          )}
        </section>
      </div>
    </>
  )
}
