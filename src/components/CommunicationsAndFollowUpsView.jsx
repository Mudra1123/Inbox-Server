import { useState } from 'react'
import {
  AlertTriangle, BellRing, CalendarDays, Check, CheckCircle2, Clock3, Mail,
  MessageSquare, Phone, Plus, Search, ShieldCheck, Users, X,
} from 'lucide-react'
import { api } from '../lib/api'
import { formatPortalDateTime, formatPortalSmartDate } from '../utils/dateFormat'

const COMM_TYPES = ['Email', 'Phone Call', 'Meeting', 'WhatsApp', 'Other']

const dateTimeLabel = (value) => formatPortalDateTime(value)

const dateLabel = (value) => formatPortalSmartDate(value)

const typeIcon = {
  Email: Mail,
  'Phone Call': Phone,
  Meeting: Users,
  WhatsApp: MessageSquare,
  Other: MessageSquare,
}

export function CommunicationsPage({ communications, clients, projects, users, currentUser, query, onRefresh, notify }) {
  const [typeFilter, setTypeFilter] = useState('All')
  const [clientFilter, setClientFilter] = useState('')
  const [showModal, setShowModal] = useState(false)

  const filtered = communications.filter((cm) => {
    if (typeFilter !== 'All' && cm.communication_type !== typeFilter) return false
    if (clientFilter && cm.client_id !== clientFilter) return false
    if (query.trim()) {
      const hay = [
        cm.subject,
        cm.description,
        cm.communication_type,
        cm.client?.company_name,
        cm.client?.name,
        cm.project?.name,
        cm.employee?.full_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(query.trim().toLowerCase())) return false
    }
    return true
  })

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CLIENT COMMUNICATION MANAGEMENT</div>
          <h1>Communication history</h1>
          <p>Chronological record of client emails, phone calls, meetings, and logged communications.</p>
        </div>
        <div className="heading-actions">
          <select className="filter-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by communication type">
            <option value="All">All types</option>
            {COMM_TYPES.map((t) => <option key={t} value={t}>{t === 'WhatsApp' ? 'WhatsApp (manual record)' : t}</option>)}
          </select>
          <select className="filter-select" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)} aria-label="Filter by client">
            <option value="">All clients</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </select>
          <button className="button button-primary" onClick={() => setShowModal(true)}>
            <Plus size={16} /> Log communication
          </button>
        </div>
      </div>

      <section className="panel table-panel">
        <div className="table-heading">
          <div>
            <h2>Chronological communication log</h2>
            <span>{filtered.length} recorded interactions</span>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>DATE & TIME</th>
                <th>TYPE</th>
                <th>CLIENT</th>
                <th>SUBJECT & DETAILS</th>
                <th>PROJECT</th>
                <th>EMPLOYEE</th>
                <th>FOLLOW-UP</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((cm) => {
                const Icon = typeIcon[cm.communication_type] || MessageSquare
                return (
                  <tr key={cm.id}>
                    <td>{dateTimeLabel(cm.occurred_at)}</td>
                    <td>
                      <span className="status-pill status-progress">
                        <Icon size={12} /> {cm.communication_type === 'WhatsApp' ? 'WhatsApp (manual)' : cm.communication_type}
                      </span>
                    </td>
                    <td>
                      <div className="project-name-cell">
                        <strong>{cm.client?.company_name || '—'}</strong>
                        <small>{cm.client?.name || ''}</small>
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'normal', maxWidth: 320 }}>
                      <div className="project-name-cell">
                        <strong>{cm.subject} {cm.is_demo && <span className="demo-badge">DEMO</span>}</strong>
                        <small>{cm.description}</small>
                      </div>
                    </td>
                    <td>{cm.project?.name || '—'}</td>
                    <td>{cm.employee?.full_name || '—'}</td>
                    <td>
                      {cm.follow_up_required ? (
                        <span className="status-pill status-waiting">Due {dateLabel(cm.follow_up_date)}</span>
                      ) : 'None'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="empty-state">
              <Search size={24} />
              <strong>No communication records</strong>
              <span>Log a phone call, meeting, email note, or manual WhatsApp conversation.</span>
            </div>
          )}
        </div>
      </section>

      {showModal && (
        <CommunicationModal
          clients={clients}
          projects={projects}
          users={users}
          currentUser={currentUser}
          onClose={() => setShowModal(false)}
          onSaved={async () => {
            setShowModal(false)
            await onRefresh()
          }}
          notify={notify}
        />
      )}
    </>
  )
}

function CommunicationModal({ clients, projects, users, currentUser, onClose, onSaved, notify }) {
  const isAdmin = currentUser?.role === 'admin'
  const [form, setForm] = useState({
    client_id: clients[0]?.id || '',
    project_id: '',
    employee_id: isAdmin ? (users[0]?.id || currentUser?.id || '') : (currentUser?.id || ''),
    communication_type: 'Phone Call',
    subject: '',
    description: '',
    occurred_at: new Date().toISOString().slice(0, 16),
    follow_up_required: false,
    follow_up_date: '',
  })
  const [saving, setSaving] = useState(false)

  const update = (k) => (e) => setForm((c) => ({ ...c, [k]: e.target.value }))
  const clientProjects = projects.filter((p) => !form.client_id || p.client_id === form.client_id)

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.createCommunication({
        ...form,
        project_id: form.project_id || null,
        follow_up_date: form.follow_up_required ? form.follow_up_date || null : null,
      })
      notify(form.follow_up_required ? 'Communication logged and follow-up scheduled' : 'Communication logged')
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
            <span className="eyebrow">COMMUNICATION LOG</span>
            <h2>Log client interaction</h2>
            <p>Records company-client discussions. Optional follow-up reminders are automatically scheduled.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="form-grid">
          <label>Client *
            <select required value={form.client_id} onChange={update('client_id')}>
              <option value="" disabled>Select client...</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name} ({c.name})</option>)}
            </select>
          </label>
          <label>Communication type *
            <select value={form.communication_type} onChange={update('communication_type')}>
              {COMM_TYPES.map((t) => <option key={t} value={t}>{t === 'WhatsApp' ? 'WhatsApp (manual record only)' : t}</option>)}
            </select>
          </label>
          <label>Related project
            <select value={form.project_id} onChange={update('project_id')}>
              <option value="">None</option>
              {clientProjects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}
            </select>
          </label>
          <label>Employee responsible
            <select value={form.employee_id} onChange={update('employee_id')} disabled={!isAdmin}>
              {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </label>
          <label className="form-full">Subject *<input required value={form.subject} onChange={update('subject')} placeholder="e.g. Scope approval call" /></label>
          <label>Date and time<input type="datetime-local" value={form.occurred_at} onChange={update('occurred_at')} /></label>
          <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 20 }}>
            <input
              type="checkbox"
              style={{ width: 16, height: 16 }}
              checked={form.follow_up_required}
              onChange={(e) => setForm((c) => ({ ...c, follow_up_required: e.target.checked }))}
            />
            <span>Follow-up required</span>
          </label>
          {form.follow_up_required && (
            <label className="form-full">Follow-up reminder date *
              <input required type="date" value={form.follow_up_date} onChange={update('follow_up_date')} />
            </label>
          )}
          <label className="form-full">Description *<textarea required rows={3} value={form.description} onChange={update('description')} placeholder="Summary of conversation, client feedback, action items..." /></label>
        </div>

        <div className="modal-footer">
          <span><ShieldCheck size={14} /> Saved to communication_logs</span>
          <div>
            <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={saving}>
              <Check size={15} /> {saving ? 'Saving...' : 'Save communication'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

export function FollowUpsPage({ followUps, clients, projects, users, currentUser, query, onRefresh, notify }) {
  const [bucket, setBucket] = useState('all')
  const [showModal, setShowModal] = useState(false)
  const today = new Date().toISOString().slice(0, 10)

  const enriched = followUps.map((f) => ({
    ...f,
    is_overdue: f.status === 'Pending' && f.due_date < today,
    is_upcoming: f.status === 'Pending' && f.due_date >= today,
  }))

  const filtered = enriched.filter((f) => {
    if (bucket === 'overdue' && !f.is_overdue) return false
    if (bucket === 'upcoming' && !f.is_upcoming) return false
    if (bucket === 'completed' && f.status !== 'Completed') return false
    if (query.trim()) {
      const hay = [f.title, f.description, f.client?.company_name, f.project?.name, f.assigned_employee?.full_name]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(query.trim().toLowerCase())) return false
    }
    return true
  })

  const overdueCount = enriched.filter((f) => f.is_overdue).length
  const upcomingCount = enriched.filter((f) => f.is_upcoming).length
  const completedCount = enriched.filter((f) => f.status === 'Completed').length

  const markComplete = async (fu) => {
    try {
      await api.updateFollowUp(fu.id, { status: 'Completed' })
      notify(`Follow-up "${fu.title}" marked completed`)
      await onRefresh()
    } catch (err) {
      notify(err.message)
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CLIENT FOLLOW-UP SYSTEM</div>
          <h1>Follow-ups & reminders</h1>
          <p>Schedule client reminders, track overdue actions, and mark completed follow-ups.</p>
        </div>
        <div className="heading-actions">
          <button className="button button-primary" onClick={() => setShowModal(true)}>
            <Plus size={16} /> Schedule follow-up
          </button>
        </div>
      </div>

      <div className="client-summary-row">
        <div className="summary-chip clickable-row" onClick={() => setBucket('all')}>
          <span className="summary-chip-icon"><BellRing size={16} /></span>
          <span><strong>{enriched.length}</strong><small>Total follow-ups</small></span>
        </div>
        <div className="summary-chip clickable-row" onClick={() => setBucket('overdue')}>
          <span className="summary-chip-icon chip-amber"><AlertTriangle size={16} /></span>
          <span><strong>{overdueCount}</strong><small>Overdue</small></span>
        </div>
        <div className="summary-chip clickable-row" onClick={() => setBucket('upcoming')}>
          <span className="summary-chip-icon"><Clock3 size={16} /></span>
          <span><strong>{upcomingCount}</strong><small>Upcoming</small></span>
        </div>
        <div className="summary-chip clickable-row" onClick={() => setBucket('completed')}>
          <span className="summary-chip-icon chip-green"><CheckCircle2 size={16} /></span>
          <span><strong>{completedCount}</strong><small>Completed</small></span>
        </div>
      </div>

      <div className="crm-tabs">
        {[
          { key: 'all', label: `All (${enriched.length})` },
          { key: 'overdue', label: `Overdue (${overdueCount})` },
          { key: 'upcoming', label: `Pending / Upcoming (${upcomingCount})` },
          { key: 'completed', label: `Completed (${completedCount})` },
        ].map((tab) => (
          <button
            key={tab.key}
            className={`crm-tab ${bucket === tab.key ? 'crm-tab-active' : ''}`}
            onClick={() => setBucket(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <section className="panel table-panel">
        <div className="table-heading">
          <div>
            <h2>Scheduled follow-ups</h2>
            <span>{filtered.length} follow-up activities</span>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>REMINDER DATE</th>
                <th>TITLE & DESCRIPTION</th>
                <th>CLIENT</th>
                <th>PROJECT</th>
                <th>ASSIGNED TO</th>
                <th>STATUS</th>
                <th>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((fu) => (
                <tr key={fu.id}>
                  <td>
                    <span className={fu.is_overdue ? 'text-danger' : ''}>
                      <CalendarDays size={13} style={{ display: 'inline', marginRight: 5 }} />
                      {dateLabel(fu.due_date)}
                    </span>
                  </td>
                  <td style={{ whiteSpace: 'normal', maxWidth: 300 }}>
                    <div className="project-name-cell">
                      <strong>{fu.title} {fu.is_demo && <span className="demo-badge">DEMO</span>}</strong>
                      <small>{fu.description || '—'}</small>
                    </div>
                  </td>
                  <td>{fu.client?.company_name || '—'}</td>
                  <td>{fu.project?.name || '—'}</td>
                  <td>{fu.assigned_employee?.full_name || 'Unassigned'}</td>
                  <td>
                    {fu.is_overdue ? (
                      <span className="status-pill status-hold"><i />Overdue</span>
                    ) : fu.status === 'Completed' ? (
                      <span className="status-pill status-complete"><i />Completed</span>
                    ) : fu.status === 'Cancelled' ? (
                      <span className="status-pill status-review"><i />Reassigned / Closed</span>
                    ) : (
                      <span className="status-pill status-waiting"><i />Pending</span>
                    )}
                  </td>
                  <td>
                    {fu.status !== 'Completed' ? (
                      <button className="button button-secondary btn-xs" onClick={() => markComplete(fu)}>
                        <Check size={13} /> Mark completed
                      </button>
                    ) : (
                      <span className="muted-cell">Done {fu.completed_at ? dateLabel(fu.completed_at) : ''}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="empty-state">
              <BellRing size={24} />
              <strong>No follow-ups in this view</strong>
              <span>Schedule a client follow-up reminder to stay aligned with upcoming milestones.</span>
            </div>
          )}
        </div>
      </section>

      {showModal && (
        <FollowUpModal
          clients={clients}
          projects={projects}
          users={users}
          currentUser={currentUser}
          onClose={() => setShowModal(false)}
          onSaved={async () => {
            setShowModal(false)
            await onRefresh()
          }}
          notify={notify}
        />
      )}
    </>
  )
}

function FollowUpModal({ clients, projects, users, currentUser, onClose, onSaved, notify }) {
  const isAdmin = currentUser?.role === 'admin'
  const [form, setForm] = useState({
    client_id: clients[0]?.id || '',
    project_id: '',
    assigned_employee_id: isAdmin ? (users[0]?.id || currentUser?.id || '') : (currentUser?.id || ''),
    item_type: 'follow_up',
    title: '',
    description: '',
    due_date: new Date().toISOString().slice(0, 10),
  })
  const [saving, setSaving] = useState(false)

  const update = (k) => (e) => setForm((c) => ({ ...c, [k]: e.target.value }))
  const clientProjects = projects.filter((p) => !form.client_id || p.client_id === form.client_id)

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.createFollowUp({ ...form, project_id: form.project_id || null })
      notify('Follow-up scheduled')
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
            <span className="eyebrow">FOLLOW-UP SYSTEM</span>
            <h2>Schedule client follow-up</h2>
            <p>Set a reminder date and assign responsibility to a team member.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="form-grid">
          <label>Client *
            <select required value={form.client_id} onChange={update('client_id')}>
              <option value="" disabled>Select client...</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name} ({c.name})</option>)}
            </select>
          </label>
          <label>Related project
            <select value={form.project_id} onChange={update('project_id')}>
              <option value="">None</option>
              {clientProjects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}
            </select>
          </label>
          <label>Task / reminder type
            <select value={form.item_type} onChange={update('item_type')}>
              <option value="follow_up">Follow-up</option>
              <option value="task">Task</option>
              <option value="meeting_follow_up">Meeting Follow-up</option>
            </select>
          </label>
          <label>Reminder date *<input required type="date" value={form.due_date} onChange={update('due_date')} /></label>
          <label>Assigned employee
            <select value={form.assigned_employee_id} onChange={update('assigned_employee_id')} disabled={!isAdmin}>
              {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </label>
          <label className="form-full">Follow-up title *<input required value={form.title} onChange={update('title')} placeholder="e.g. Confirm design feedback before review" /></label>
          <label className="form-full">Description<textarea rows={3} value={form.description} onChange={update('description')} placeholder="Context or talking points for this follow-up..." /></label>
        </div>

        <div className="modal-footer">
          <span><ShieldCheck size={14} /> Shown on Dashboard reminders</span>
          <div>
            <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={saving}>
              <Check size={15} /> {saving ? 'Saving...' : 'Schedule follow-up'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
