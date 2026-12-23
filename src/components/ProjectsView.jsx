import { useEffect, useState } from 'react'
import {
  Activity, CalendarDays, Check, CheckCheck, Download, Edit3, ExternalLink, FileText,
  Link2, Plus, Search, ShieldCheck, Trash2, Upload, X,
} from 'lucide-react'
import { api } from '../lib/api'
import { formatPortalSmartDate, matchesDateRange } from '../utils/dateFormat'

const PROJECT_STATUSES = [
  'New',
  'Assigned',
  'In Progress',
  'Waiting for Client',
  'Under Review',
  'Revision Required',
  'Completed',
  'Delivered',
  'On Hold',
  'Cancelled',
]
const PROJECT_PRIORITIES = ['Low', 'Normal', 'High', 'Urgent']

const statusClass = {
  'In Progress': 'status-progress',
  'Under Review': 'status-review',
  'Waiting for Client': 'status-waiting',
  'Revision Required': 'status-waiting',
  Completed: 'status-complete',
  Delivered: 'status-complete',
  Assigned: 'status-assigned',
  'On Hold': 'status-hold',
  Cancelled: 'status-hold',
  New: 'status-assigned',
}

const dateLabel = (value) => formatPortalSmartDate(value)

export function ProjectsPage({ projects, clients, users, conversations, currentUser, query, onRefresh, notify }) {
  const [view, setView] = useState('Table')
  const [statusFilter, setStatusFilter] = useState('All projects')
  const [priorityFilter, setPriorityFilter] = useState('All')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [selectedProjectId, setSelectedProjectId] = useState(null)
  const [modalProject, setModalProject] = useState(null)

  const filtered = projects.filter((p) => {
    if (statusFilter !== 'All projects' && p.status !== statusFilter) return false
    if (priorityFilter !== 'All' && p.priority !== priorityFilter) return false
    if ((startDate || endDate) && !matchesDateRange(p.deadline || p.assigned_date || p.start_date || p.created_at, startDate, endDate)) {
      return false
    }
    if (query.trim()) {
      const hay = [
        p.project_code,
        p.name,
        p.category,
        p.status,
        p.client?.company_name,
        p.client?.name,
        p.assigned_employee?.full_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(query.trim().toLowerCase())) return false
    }
    return true
  })

  const completedCount = projects.filter((p) => ['Completed', 'Delivered'].includes(p.status)).length
  const inProgressCount = projects.filter((p) => ['In Progress', 'Under Review', 'Waiting for Client', 'Revision Required'].includes(p.status)).length
  const pendingCount = projects.filter((p) => ['New', 'Assigned', 'On Hold'].includes(p.status)).length

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">DELIVERY & PROJECT MANAGEMENT</div>
          <h1>Projects</h1>
          <p>Assign client work, track progress milestones, upload deliverables, and link conversations.</p>
        </div>
        <div className="heading-actions">
          <button className="button button-primary" onClick={() => setModalProject({})}>
            <Plus size={16} /> New project
          </button>
        </div>
      </div>

      <div className="project-metrics">
        <div><span className="metric-dot metric-blue" /><span>All projects</span><strong>{projects.length}</strong></div>
        <div><span className="metric-dot metric-green" /><span>Completed / Delivered</span><strong>{completedCount}</strong></div>
        <div><span className="metric-dot metric-amber" /><span>In progress</span><strong>{inProgressCount}</strong></div>
        <div><span className="metric-dot metric-purple" /><span>Pending / New</span><strong>{pendingCount}</strong></div>
      </div>

      <section className="panel table-panel projects-panel">
        <div className="table-heading project-table-heading">
          <div>
            <h2>Project portfolio</h2>
            <span>Showing {filtered.length} of {projects.length} projects</span>
          </div>
          <div className="project-controls">
            <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="All projects">All statuses</option>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select aria-label="Filter by priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
              <option value="All">All priorities</option>
              {PROJECT_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <input
              type="date"
              aria-label="Project filter start date"
              className="filter-select"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <input
              type="date"
              aria-label="Project filter end date"
              className="filter-select"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
            {(startDate || endDate) && (
              <button
                type="button"
                className="button button-secondary btn-xs"
                onClick={() => {
                  setStartDate('')
                  setEndDate('')
                }}
              >
                All Dates
              </button>
            )}
            <div className="view-switch">
              <button className={view === 'Table' ? 'view-selected' : ''} onClick={() => setView('Table')}>Table</button>
              <button className={view === 'Cards' ? 'view-selected' : ''} onClick={() => setView('Cards')}>Cards</button>
            </div>
          </div>
        </div>

        {view === 'Table' ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>PROJECT</th>
                  <th>CLIENT</th>
                  <th>STATUS</th>
                  <th>PRIORITY</th>
                  <th>DEADLINE</th>
                  <th>PROGRESS</th>
                  <th>OWNER</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((project) => {
                  const ownerName = project.assigned_employee?.full_name || 'Unassigned'
                  const ownerInitials = project.assigned_employee?.avatar_initials || ownerName.split(' ').map((w) => w[0]).join('').slice(0, 2)
                  return (
                    <tr key={project.id} className="clickable-row" onClick={() => setSelectedProjectId(project.id)}>
                      <td>
                        <div className="project-name-cell">
                          <strong>{project.name} {project.is_demo && <span className="demo-badge">DEMO</span>}</strong>
                          <small>{project.project_code} <span>·</span> {project.category}</small>
                        </div>
                      </td>
                      <td>
                        <div className="project-name-cell">
                          <strong>{project.client?.company_name || '—'}</strong>
                          <small>{project.client?.email || ''}</small>
                        </div>
                      </td>
                      <td><span className={`status-pill ${statusClass[project.status] || 'status-assigned'}`}><i />{project.status}</span></td>
                      <td><span className={`priority-text priority-${String(project.priority || 'normal').toLowerCase()}`}>{project.priority}</span></td>
                      <td>{dateLabel(project.deadline)}</td>
                      <td>
                        <div className="progress-cell">
                          <div className="progress-track"><span style={{ width: `${project.progress ?? 0}%` }} /></div>
                          <small>{project.progress ?? 0}%</small>
                        </div>
                      </td>
                      <td>
                        <div className="owner-cell">
                          <div className="owner-avatar">{ownerInitials}</div>
                          {ownerName}
                        </div>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <button className="icon-button" aria-label="Edit project" onClick={() => setModalProject(project)}>
                          <Edit3 size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <div className="empty-state">
                <Search size={24} />
                <strong>No matching projects</strong>
                <span>Adjust your filters or create a new client project.</span>
              </div>
            )}
          </div>
        ) : (
          <div className="project-cards">
            {filtered.map((project) => {
              const ownerName = project.assigned_employee?.full_name || 'Unassigned'
              const ownerInitials = project.assigned_employee?.avatar_initials || ownerName.split(' ').map((w) => w[0]).join('').slice(0, 2)
              return (
                <article className="project-card clickable-row" key={project.id} onClick={() => setSelectedProjectId(project.id)}>
                  <div className="project-card-top">
                    <span className="project-category">{project.category} · {project.project_code}</span>
                    {project.is_demo && <span className="demo-badge">DEMO</span>}
                  </div>
                  <h3>{project.name}</h3>
                  <p>{project.client?.company_name || '—'}</p>
                  <div className="project-card-status">
                    <span className={`status-pill ${statusClass[project.status] || 'status-assigned'}`}><i />{project.status}</span>
                    <span className={`priority-text priority-${String(project.priority || 'normal').toLowerCase()}`}>{project.priority} priority</span>
                  </div>
                  <div className="card-progress-label"><span>Progress</span><strong>{project.progress ?? 0}%</strong></div>
                  <div className="progress-track"><span style={{ width: `${project.progress ?? 0}%` }} /></div>
                  <div className="project-card-footer">
                    <span><CalendarDays size={14} />Due {dateLabel(project.deadline, { month: 'short', day: 'numeric' })}</span>
                    <span><div className="owner-avatar">{ownerInitials}</div>{ownerName}</span>
                  </div>
                </article>
              )
            })}
            {filtered.length === 0 && (
              <div className="empty-state" style={{ gridColumn: '1/-1' }}>
                <Search size={24} />
                <strong>No matching projects</strong>
              </div>
            )}
          </div>
        )}
      </section>

      {selectedProjectId && (
        <ProjectDetailDrawer
          projectId={selectedProjectId}
          conversations={conversations}
          currentUser={currentUser}
          onClose={() => setSelectedProjectId(null)}
          onEdit={(proj) => {
            setSelectedProjectId(null)
            setModalProject(proj)
          }}
          onRefresh={onRefresh}
          notify={notify}
        />
      )}

      {modalProject !== null && (
        <ProjectFormModal
          initial={modalProject}
          clients={clients}
          users={users}
          currentUser={currentUser}
          onClose={() => setModalProject(null)}
          onSaved={async () => {
            setModalProject(null)
            await onRefresh()
          }}
          notify={notify}
        />
      )}
    </>
  )
}

function ProjectDetailDrawer({ projectId, conversations, currentUser, onClose, onEdit, onRefresh, notify }) {
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [updateText, setUpdateText] = useState('')
  const [nextStatus, setNextStatus] = useState('')
  const [nextProgress, setNextProgress] = useState(0)
  const [deliveryLink, setDeliveryLink] = useState('')
  const [selectedConvId, setSelectedConvId] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.getProject(projectId)
      setDetail(res)
      setNextStatus(res.project.status)
      setNextProgress(res.project.progress ?? 0)
      setDeliveryLink(res.project.final_delivery_link || '')
    } catch (err) {
      notify(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [projectId])

  const submitProgress = async (e) => {
    e.preventDefault()
    if (!updateText.trim()) return
    setBusy(true)
    try {
      await api.addProjectUpdate(projectId, {
        update_text: updateText.trim(),
        status_after: nextStatus,
        progress_percent: Number(nextProgress),
        final_delivery_link: deliveryLink || null,
      })
      setUpdateText('')
      notify('Project progress updated')
      await load()
      await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setBusy(true)
    try {
      await api.uploadProjectDocument(projectId, file)
      notify(`Uploaded ${file.name}`)
      await load()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
      e.target.value = ''
    }
  }

  const handleDownload = async (doc) => {
    try {
      const res = await api.getDocumentDownloadUrl(projectId, doc.id)
      window.open(res.signed_url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      notify(err.message)
    }
  }

  const handleLinkConversation = async () => {
    if (!selectedConvId) return
    try {
      await api.linkProjectConversation(projectId, selectedConvId)
      setSelectedConvId('')
      notify('Conversation linked to project')
      await load()
    } catch (err) {
      notify(err.message)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm('Delete this project permanently?')) return
    try {
      await api.deleteProject(projectId)
      notify('Project deleted')
      await onRefresh()
      onClose()
    } catch (err) {
      notify(err.message)
    }
  }

  const p = detail?.project

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="email-drawer">
        <div className="drawer-toolbar">
          <span className="eyebrow">PROJECT DETAILS {p ? `· ${p.project_code}` : ''}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            {p && (
              <>
                <button className="button button-secondary btn-xs" onClick={() => onEdit(p)}><Edit3 size={13} /> Edit</button>
                {currentUser?.role === 'admin' && (
                  <button className="button button-secondary btn-xs text-danger" onClick={handleDelete}><Trash2 size={13} /></button>
                )}
              </>
            )}
            <button className="icon-button" onClick={onClose}><X size={18} /></button>
          </div>
        </div>

        {loading || !p ? (
          <div className="empty-state">Loading project details...</div>
        ) : (
          <div className="drawer-message">
            <div className="message-label">
              <span className={`status-pill ${statusClass[p.status] || 'status-assigned'}`}><i />{p.status}</span>
              <span className="message-thread">{p.project_code} · {p.category}</span>
            </div>
            <h2>{p.name} {p.is_demo && <span className="demo-badge">DEMO</span>}</h2>
            <p className="muted-empty" style={{ marginBottom: 14 }}>{p.description || 'No description provided.'}</p>

            <div className="client-detail-grid" style={{ padding: '12px 0', borderTop: '1px solid #edf0f4' }}>
              <div><span>CLIENT</span><strong>{p.client?.company_name} ({p.client?.email})</strong></div>
              <div><span>ASSIGNED TO</span><strong>{p.assigned_employee?.full_name || 'Unassigned'}</strong></div>
              <div><span>ASSIGNED / START</span><strong>{dateLabel(p.assigned_date)} / {dateLabel(p.start_date)}</strong></div>
              <div><span>DEADLINE / DELIVERED</span><strong>{dateLabel(p.deadline)} / {dateLabel(p.delivery_date)}</strong></div>
              <div><span>PRIORITY / AMOUNT</span><strong>{p.priority} {p.amount != null ? `· $${Number(p.amount).toLocaleString('en-CA')}` : ''}</strong></div>
              <div>
                <span>FINAL DELIVERY LINK</span>
                <strong>
                  {/^https?:\/\//i.test(p.final_delivery_link || '') ? (
                    <a href={p.final_delivery_link} target="_blank" rel="noreferrer" className="text-button">
                      Open deliverable <ExternalLink size={12} />
                    </a>
                  ) : 'Not recorded'}
                </strong>
              </div>
            </div>

            <form className="drawer-subpanel" onSubmit={submitProgress}>
              <h3>Record progress update or delivery</h3>
              <div className="form-grid" style={{ marginTop: 8 }}>
                <label>Status
                  <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}>
                    {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <label>Progress ({nextProgress}%)
                  <input type="range" min="0" max="100" value={nextProgress} onChange={(e) => setNextProgress(Number(e.target.value))} />
                </label>
                <label className="form-full">Final delivery link (optional)
                  <input type="url" value={deliveryLink} onChange={(e) => setDeliveryLink(e.target.value)} placeholder="https://..." />
                </label>
                <label className="form-full">Progress update note *
                  <textarea rows={2} required value={updateText} onChange={(e) => setUpdateText(e.target.value)} placeholder="Describe milestone completed, review notes, or delivery confirmation..." />
                </label>
              </div>
              <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="button button-primary btn-xs" disabled={busy}>
                  <CheckCheck size={14} /> Save progress update
                </button>
              </div>
            </form>

            <div className="drawer-subpanel">
              <div className="drawer-section-heading">
                <h3>Project documents</h3>
                <span>{(detail.documents || []).length}</span>
                <label className="button button-secondary btn-xs" style={{ marginLeft: 'auto', cursor: 'pointer' }}>
                  <Upload size={13} /> Upload file
                  <input type="file" hidden onChange={handleUpload} disabled={busy} />
                </label>
              </div>
              {(detail.documents || []).length ? detail.documents.map((doc) => (
                <div className="client-project-row" key={doc.id}>
                  <div>
                    <strong><FileText size={13} style={{ display: 'inline', marginRight: 5 }} />{doc.file_name}</strong>
                    <span>{doc.size_bytes ? `${Math.round(doc.size_bytes / 1024)} KB` : ''} · {doc.uploader?.full_name || 'Team'}</span>
                  </div>
                  <button className="button button-secondary btn-xs" onClick={() => handleDownload(doc)}>
                    <Download size={12} /> Download
                  </button>
                </div>
              )) : <p className="muted-empty">No project documents uploaded yet.</p>}
            </div>

            <div className="drawer-subpanel">
              <div className="drawer-section-heading">
                <h3>Linked email conversations</h3>
                <span>{(detail.email_links || []).length}</span>
              </div>
              {conversations.length > 0 && (
                <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                  <select className="filter-select" style={{ flex: 1 }} value={selectedConvId} onChange={(e) => setSelectedConvId(e.target.value)}>
                    <option value="">Select synced conversation to link...</option>
                    {conversations.map((cv) => (
                      <option key={cv.id} value={cv.id}>{cv.subject}</option>
                    ))}
                  </select>
                  <button type="button" className="button button-secondary btn-xs" onClick={handleLinkConversation}>
                    <Link2 size={13} /> Link
                  </button>
                </div>
              )}
              {(detail.email_links || []).length ? detail.email_links.map((lk) => (
                <div className="client-project-row" key={lk.id}>
                  <div>
                    <strong>{lk.conversation?.subject || 'Conversation'}</strong>
                    <span>Thread: {lk.conversation?.gmail_thread_id || lk.conversation_id}</span>
                  </div>
                </div>
              )) : (
                <p className="muted-empty">
                  No email threads linked yet.
                </p>
              )}
            </div>

            <div className="drawer-subpanel">
              <div className="drawer-section-heading">
                <h3>Project update history</h3>
                <span>{(detail.updates || []).length}</span>
              </div>
              {(detail.updates || []).length ? detail.updates.map((u) => (
                <div className="client-project-row" key={u.id}>
                  <div>
                    <strong>{u.update_text}</strong>
                    <span>{dateLabel(u.created_at)} · {u.employee?.full_name || 'Team'} · {u.status_after || ''} ({u.progress_percent ?? 0}%)</span>
                  </div>
                </div>
              )) : <p className="muted-empty">No updates logged yet.</p>}
            </div>
          </div>
        )}
      </aside>
    </div>
  )
}

function ProjectFormModal({ initial, clients, users, currentUser, onClose, onSaved, notify }) {
  const isEdit = Boolean(initial?.id)
  const isAdmin = currentUser?.role === 'admin'
  const [form, setForm] = useState({
    name: initial?.name || '',
    client_id: initial?.client_id || clients[0]?.id || '',
    description: initial?.description || '',
    category: initial?.category || 'General',
    assigned_date: initial?.assigned_date || new Date().toISOString().slice(0, 10),
    start_date: initial?.start_date || '',
    deadline: initial?.deadline || '',
    delivery_date: initial?.delivery_date || '',
    priority: initial?.priority || 'Normal',
    assigned_employee_id: isAdmin
      ? (initial?.assigned_employee_id || users[0]?.id || currentUser?.id || '')
      : (initial?.assigned_employee_id || currentUser?.id || ''),
    amount: initial?.amount ?? '',
    status: initial?.status || 'New',
    progress: initial?.progress ?? 0,
    notes: initial?.notes || '',
    final_delivery_link: initial?.final_delivery_link || '',
  })
  const [saving, setSaving] = useState(false)

  const update = (k) => (e) => setForm((c) => ({ ...c, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      if (isEdit) {
        await api.updateProject(initial.id, form)
        notify('Project updated')
      } else {
        await api.createProject(form)
        notify('Project created')
      }
      await onSaved()
    } catch (err) {
      notify(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <form className="form-modal" onSubmit={submit}>
        <div className="modal-heading">
          <div>
            <span className="eyebrow">PROJECT MANAGEMENT</span>
            <h2>{isEdit ? `Edit ${initial.project_code}` : 'Create new project'}</h2>
            <p>Assign project to a Canadian client and track delivery milestones.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="form-grid">
          <label className="form-full">Project name *<input required value={form.name} onChange={update('name')} placeholder="e.g. Brand identity & portal launch" /></label>
          <label>Client *
            <select required value={form.client_id} onChange={update('client_id')} disabled={!isAdmin && isEdit}>
              <option value="" disabled>Select client...</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name} ({c.name})</option>)}
            </select>
          </label>
          <label>Category<input value={form.category} onChange={update('category')} placeholder="Branding, Web Design, Consulting..." /></label>
          <label>Assigned employee
            <select value={form.assigned_employee_id} onChange={update('assigned_employee_id')} disabled={!isAdmin}>
              {isAdmin && <option value="">Unassigned</option>}
              {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </label>
          <label>Status
            <select value={form.status} onChange={update('status')}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>Priority
            <select value={form.priority} onChange={update('priority')}>
              {PROJECT_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label>Progress %<input type="number" min="0" max="100" value={form.progress} onChange={update('progress')} /></label>
          <label>Assigned date<input type="date" value={form.assigned_date} onChange={update('assigned_date')} /></label>
          <label>Start date<input type="date" value={form.start_date} onChange={update('start_date')} /></label>
          <label>Deadline<input type="date" value={form.deadline} onChange={update('deadline')} /></label>
          <label>Delivery date<input type="date" value={form.delivery_date} onChange={update('delivery_date')} /></label>
          <label>Project amount (CAD, optional)<input type="number" min="0" step="0.01" value={form.amount} onChange={update('amount')} placeholder="5000" /></label>
          <label>Final delivery link<input type="url" value={form.final_delivery_link} onChange={update('final_delivery_link')} placeholder="https://..." /></label>
          <label className="form-full">Project description<textarea rows={2} value={form.description} onChange={update('description')} placeholder="Scope, deliverables, and requirements..." /></label>
          <label className="form-full">Project notes<textarea rows={2} value={form.notes} onChange={update('notes')} placeholder="Internal delivery notes..." /></label>
        </div>

        <div className="modal-footer">
          <span><ShieldCheck size={14} /> Assigned projects appear in team timelines</span>
          <div>
            <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={saving}>
              <Check size={15} /> {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Create project'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

export function UpdatesPage({ updates }) {
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PROJECT ACTIVITY</div>
          <h1>Project updates</h1>
          <p>A chronological timeline of project milestones and status updates.</p>
        </div>
      </div>
      <section className="panel updates-panel">
        <div className="table-heading">
          <div>
            <h2>Recent project activity</h2>
            <span>{updates.length} logged milestones</span>
          </div>
        </div>
        <div className="timeline">
          {updates.map((u, idx) => (
            <div className="timeline-row" key={u.id}>
              <div className="timeline-date">{dateLabel(u.created_at, { month: 'short', day: 'numeric' })}</div>
              <div className="timeline-track">
                <div className="avatar avatar-navy">{u.employee?.avatar_initials || 'TM'}</div>
                {idx < updates.length - 1 && <span />}
              </div>
              <div className="timeline-content">
                <strong>
                  {u.employee?.full_name || 'Team member'}{' '}
                  <span>updated</span>{' '}
                  {u.project?.name || 'Project'} {u.is_demo && <span className="demo-badge">DEMO</span>}
                </strong>
                <p>
                  {u.update_text}
                  {u.status_after ? ` · Status: ${u.status_after}` : ''}
                  {u.progress_percent != null ? ` (${u.progress_percent}%)` : ''}
                </p>
              </div>
              <Activity size={15} className="table-more" style={{ marginTop: 14 }} />
            </div>
          ))}
          {updates.length === 0 && (
            <div className="empty-state">
              <Activity size={24} />
              <strong>No project updates yet</strong>
              <span>Updates appear automatically when projects are created or progress is logged.</span>
            </div>
          )}
        </div>
      </section>
    </>
  )
}
