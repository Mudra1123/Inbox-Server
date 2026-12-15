import { useEffect, useState } from 'react'
import {
  AlertCircle, Archive, CalendarDays, ChevronLeft, ChevronRight, Download, FileText, Inbox,
  Link2, Mail, Paperclip, Plus, Send, ShieldCheck, Star, Tag, Trash2, UserPlus, X,
} from 'lucide-react'
import { api } from '../lib/api'
import { GmailIntegrationPanel, getGmailStatusSummary } from './GmailIntegrationPanel'

const dateLabel = (value) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value))
}

const dateTimeLabel = (value) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-CA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}

export function InboxPage({ clients = [], projects = [], currentUser, gmailStatus, query, onOpenSettings, notify }) {
  const [folder, setFolder] = useState('Inbox')
  const [clientFilter, setClientFilter] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ emails: [], total: 0, page: 1, total_pages: 1, unmatched_count: 0 })
  const [loading, setLoading] = useState(false)
  const [selectedEmailId, setSelectedEmailId] = useState(null)

  const folders = [
    { label: 'Inbox', icon: Inbox },
    { label: 'Sent', icon: Send },
    { label: 'Drafts', icon: FileText },
    { label: 'Starred', icon: Star },
    { label: 'Important', icon: Tag },
    { label: 'Archived', icon: Archive },
    { label: 'Unmatched', icon: AlertCircle, count: data.unmatched_count || null },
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

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">READ-ONLY EMAIL MANAGEMENT · PHASE 3 READY</div>
          <h1>Email inbox</h1>
          <p>Read-only synchronized company emails, client matching, and project linking. Sending and deletion are disabled.</p>
        </div>
        <div className="heading-actions">
          <select className="filter-select" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} aria-label="Filter emails by client">
            <option value="">All clients</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </select>
          <button className="button button-primary" onClick={onOpenSettings}>
            <Link2 size={15} /> {gmailSummary.sidebarAction}
          </button>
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
                      {email.client?.company_name || email.from_name || email.from_email}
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
            <span>Scope: gmail.readonly</span>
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
              <span className="demo-tag">{em.direction?.toUpperCase()} · {em.folder}</span>
              <span className="message-thread">{em.gmail_message_id || em.id}</span>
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

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">EMAIL THREADS · PHASE 3 READY</div>
          <h1>Conversations</h1>
          <p>Client email discussions grouped by Gmail thread ID with project links.</p>
        </div>
        <div className="heading-actions">
          <select className="filter-select" value={matchedFilter} onChange={(e) => setMatchedFilter(e.target.value)} aria-label="Filter threads by match status">
            <option value="">All threads</option>
            <option value="true">Matched to client</option>
            <option value="false">Unmatched threads</option>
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
                    {cv.client?.company_name || 'Unmatched sender'}
                    {!cv.client_id && <span className="demo-badge">UNMATCHED</span>}
                  </strong>
                  <time>{dateLabel(cv.last_message_at)}</time>
                </div>
                <span>{cv.subject}</span>
                <small>{cv.snippet || '—'}</small>
                <div className="thread-meta">
                  <span><Mail size={12} /> {cv.gmail_thread_id || cv.id}</span>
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
          <p>PostgreSQL enforces unique email addresses on clients and unique Gmail thread/message IDs so incoming threads attach cleanly without duplicating clients.</p>
          <div className="thread-footnote">Read-Only Phase 3 Architecture</div>
        </aside>
      </div>

      {selectedConvId && (
        <ConversationDrawer
          conversationId={selectedConvId}
          projects={projects}
          onClose={() => setSelectedConvId(null)}
          onLinked={loadConversations}
          notify={notify}
        />
      )}
    </>
  )
}

function ConversationDrawer({ conversationId, projects, onClose, onLinked, notify }) {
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
                  <strong>{em.from_name || em.from_email}</strong>
                  <time>{dateTimeLabel(em.sent_at)}</time>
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

export function SettingsPage({ currentUser, users, gmailStatus, gmailCallbackNotice, onRefreshUsers, onRefreshGmail, notify, activeTab, onTabChange }) {
  const visibleTabs = ['General', 'Email integration', 'Team & access', 'Security']
  const [localTab, setLocalTab] = useState(activeTab || 'General')
  const tab = activeTab !== undefined ? activeTab : localTab
  const setTab = (nextTab) => {
    setLocalTab(nextTab)
    if (onTabChange) onTabChange(nextTab)
  }
  const [syncHistory, setSyncHistory] = useState([])
  const [activityLogs, setActivityLogs] = useState([])
  const [matchEmail, setMatchEmail] = useState('')
  const [matchResult, setMatchResult] = useState(null)
  const [newUser, setNewUser] = useState({ full_name: '', email: '', password: '', job_title: '' })
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (tab === 'Email integration') {
      api.getEmailSyncHistory().then((res) => setSyncHistory(res.sync_history || [])).catch(() => {})
    }
    if (tab === 'Security') {
      api.getActivityLogs().then((res) => setActivityLogs(res.activity_logs || [])).catch(() => {})
    }
  }, [tab])

  const handleCreateUser = async (e) => {
    e.preventDefault()
    setCreating(true)
    try {
      await api.createUser(newUser)
      notify(`Created workspace account for ${newUser.full_name}`)
      setNewUser({ full_name: '', email: '', password: '', job_title: '' })
      await onRefreshUsers()
    } catch (err) {
      notify(err.message)
    } finally {
      setCreating(false)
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

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PREFERENCES & ADMINISTRATION</div>
          <h1>Settings</h1>
          <p>Workspace configuration, Phase 3 Gmail connection, team roles, and security audit logs.</p>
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
              {item}
              {item === 'Email integration' && (
                <span className="settings-disconnected">{getGmailStatusSummary(gmailStatus).badge}</span>
              )}
            </button>
          ))}
        </aside>

        <section className="panel settings-content">
          {tab === 'General' && (
            <>
              <h2>Workspace profile</h2>
              <p>Active Phase 2/3 environment connected to Supabase PostgreSQL, Auth, and Storage.</p>
              <label>Workspace name<input value="Northstar Studio · Canadian CRM Portal" readOnly /></label>
              <label>Default client country<input value="Canada" readOnly /></label>
              <label>Historical record period<input value="January 1, 2026 – June 30, 2026 (plus ongoing)" readOnly /></label>
              <div className="demo-note inline-note">
                <ShieldCheck size={14} /> Signed in as <strong>{currentUser?.full_name}</strong> ({currentUser?.email}).
              </div>
            </>
          )}

          {tab === 'Email integration' && (
            <>
              <GmailIntegrationPanel
                gmailStatus={gmailStatus}
                callbackNotice={gmailCallbackNotice}
                onRefresh={onRefreshGmail}
                notify={notify}
              />

              <div className="settings-divider" />
              <h3>Test client-email matching</h3>
              <p>Verify that incoming email addresses match existing Canadian clients without creating duplicates.</p>
              <form onSubmit={handleTestMatch} style={{ display: 'flex', gap: 8, maxWidth: 460 }}>
                <input
                  type="email"
                  required
                  value={matchEmail}
                  onChange={(e) => setMatchEmail(e.target.value)}
                  placeholder="Enter client email to match..."
                  style={{ flex: 1 }}
                />
                <button type="submit" className="button button-secondary">Match client</button>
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
              <h3>Sync history ({syncHistory.length})</h3>
              {syncHistory.length === 0 && <p className="muted-empty">No Gmail sync runs recorded yet.</p>}
            </>
          )}

          {tab === 'Team & access' && (
            <>
              <h2>Team & workspace access</h2>
              <p>Manage company workspace user accounts and active status.</p>
              <div className="table-scroll" style={{ marginBottom: 18 }}>
                <table>
                  <thead>
                    <tr>
                      <th>NAME</th>
                      <th>EMAIL</th>
                      <th>TITLE</th>
                      <th>STATUS</th>
                      <th>ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td><strong>{u.full_name}</strong></td>
                        <td>{u.email}</td>
                        <td>{u.job_title || 'Team Member'}</td>
                        <td><span className={`client-status ${u.is_active ? 'client-active' : 'client-inactive'}`}><i />{u.is_active ? 'Active' : 'Inactive'}</span></td>
                        <td>
                          <div className="row-actions">
                            <button className="button button-secondary btn-xs" onClick={() => handleToggleActive(u)} disabled={u.id === currentUser?.id}>
                              {u.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form onSubmit={handleCreateUser} className="drawer-subpanel">
                <h3><UserPlus size={14} style={{ display: 'inline', marginRight: 5 }} />Add team member</h3>
                <div className="form-grid" style={{ marginTop: 10 }}>
                  <label>Full name *<input required value={newUser.full_name} onChange={(e) => setNewUser((c) => ({ ...c, full_name: e.target.value }))} /></label>
                  <label>Email *<input required type="email" value={newUser.email} onChange={(e) => setNewUser((c) => ({ ...c, email: e.target.value }))} /></label>
                  <label>Temporary password *<input required type="password" minLength={8} value={newUser.password} onChange={(e) => setNewUser((c) => ({ ...c, password: e.target.value }))} /></label>
                  <label>Job title<input value={newUser.job_title} onChange={(e) => setNewUser((c) => ({ ...c, job_title: e.target.value }))} placeholder="Team Member" /></label>
                </div>
                <div style={{ marginTop: 10 }}>
                  <button type="submit" className="button button-primary btn-xs" disabled={creating}>
                    <Plus size={14} /> {creating ? 'Creating...' : 'Create team member'}
                  </button>
                </div>
              </form>
            </>
          )}

          {tab === 'Security' && (
            <>
              <h2>Security & activity audit logs</h2>
              <p>All client, lead, project, communication, and follow-up mutations are logged with actor identity.</p>
              <div className="demo-note inline-note" style={{ marginBottom: 14 }}>
                <ShieldCheck size={14} /> PostgreSQL Row Level Security (RLS) enabled on all tables · Private Storage buckets · Read-only OAuth tokens encrypted server-side.
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>TIMESTAMP</th>
                      <th>ACTOR</th>
                      <th>ACTION</th>
                      <th>SUMMARY</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activityLogs.map((log) => (
                      <tr key={log.id}>
                        <td>{dateLabel(log.created_at)}</td>
                        <td>{log.actor?.full_name || log.actor_email || 'System'}</td>
                        <td><code>{log.action}</code></td>
                        <td style={{ whiteSpace: 'normal' }}>{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {activityLogs.length === 0 && <p className="muted-empty" style={{ padding: 14 }}>No activity logs recorded yet.</p>}
              </div>
            </>
          )}
        </section>
      </div>
    </>
  )
}
