import { useEffect, useState } from 'react'
import {
  Activity, Archive, BriefcaseBusiness, Check, Edit3, Mail, MoreHorizontal, Phone,
  Plus, Search, ShieldCheck, Trash2, Users, X,
} from 'lucide-react'
import { api } from '../lib/api'

const CLIENT_STATUSES = ['Lead', 'Contacted', 'Interested', 'Active', 'Inactive', 'Archived']
const CLIENT_TYPES = ['Corporate', 'SMB', 'Startup', 'Enterprise', 'Agency', 'Healthcare', 'Retail', 'E-commerce']

const dateLabel = (value, options = { month: 'short', day: 'numeric', year: 'numeric' }) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-CA', options).format(new Date(value))
}

const statusClassMap = {
  Active: 'client-active',
  Lead: 'client-prospect',
  Contacted: 'client-prospect',
  Interested: 'client-prospect',
  Inactive: 'client-inactive',
  Archived: 'client-archived',
}

export function ClientsPage({ clients, users, currentUser, query, onRefresh, notify, onOpenCommunications }) {
  const [section, setSection] = useState('All')
  const [selectedClientId, setSelectedClientId] = useState(null)
  const [modalClient, setModalClient] = useState(null)
  const [typeFilter, setTypeFilter] = useState('All')

  const filtered = clients.filter((c) => {
    if (section === 'Active' && c.status !== 'Active') return false
    if (section === 'Inactive' && c.status !== 'Inactive') return false
    if (section === 'Leads' && !['Lead', 'Contacted', 'Interested'].includes(c.status)) return false
    if (section === 'Archived' && c.status !== 'Archived') return false
    if (typeFilter !== 'All' && c.client_type !== typeFilter) return false
    if (query.trim()) {
      const hay = [c.client_code, c.name, c.company_name, c.email, c.alternative_email, c.city, c.country]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(query.trim().toLowerCase())) return false
    }
    return true
  })

  const activeCount = clients.filter((c) => c.status === 'Active').length
  const leadCount = clients.filter((c) => ['Lead', 'Contacted', 'Interested'].includes(c.status)).length
  const inactiveCount = clients.filter((c) => c.status === 'Inactive').length

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CRM MODULE · CANADIAN CLIENT DIRECTORY</div>
          <h1>Clients</h1>
          <p>Manage Canadian client profiles, communication history, and connected projects.</p>
        </div>
        <div className="heading-actions">
          <select className="filter-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by client type">
            <option value="All">All types</option>
            {CLIENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <button className="button button-primary" onClick={() => setModalClient({})}>
            <Plus size={16} /> Add client
          </button>
        </div>
      </div>

      <div className="crm-tabs">
        {[
          { key: 'All', label: `All Clients (${clients.length})` },
          { key: 'Active', label: `Active Clients (${activeCount})` },
          { key: 'Leads', label: `Potential / Leads (${leadCount})` },
          { key: 'Inactive', label: `Inactive Clients (${inactiveCount})` },
          { key: 'Archived', label: `Archived (${clients.filter((c) => c.status === 'Archived').length})` },
          { key: 'History', label: 'Client Communication History' },
        ].map((tab) => (
          <button
            key={tab.key}
            className={`crm-tab ${section === tab.key ? 'crm-tab-active' : ''}`}
            onClick={() => {
              if (tab.key === 'History') {
                onOpenCommunications()
              } else {
                setSection(tab.key)
              }
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="client-summary-row">
        <div className="summary-chip">
          <span className="summary-chip-icon"><Users size={16} /></span>
          <span><strong>{clients.length}</strong><small>Total clients</small></span>
        </div>
        <div className="summary-chip">
          <span className="summary-chip-icon chip-green"><Activity size={16} /></span>
          <span><strong>{activeCount}</strong><small>Active clients</small></span>
        </div>
        <div className="summary-chip">
          <span className="summary-chip-icon chip-amber"><BriefcaseBusiness size={16} /></span>
          <span><strong>{clients.reduce((s, c) => s + (c.total_projects || 0), 0)}</strong><small>Assigned projects</small></span>
        </div>
        <div className="summary-chip">
          <span className="summary-chip-icon chip-purple"><Mail size={16} /></span>
          <span><strong>{clients.reduce((s, c) => s + (c.total_conversations || 0), 0)}</strong><small>Logged conversations</small></span>
        </div>
      </div>

      <section className="panel table-panel">
        <div className="table-heading">
          <div>
            <h2>{section === 'All' ? 'All clients' : `${section} clients`}</h2>
            <span>Showing {filtered.length} of {clients.length} records · PostgreSQL live data</span>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>CLIENT</th>
                <th>ID & TYPE</th>
                <th>LOCATION</th>
                <th>EMAIL</th>
                <th>PROJECTS</th>
                <th>LAST CONTACT</th>
                <th>OWNER</th>
                <th>STATUS</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((client, index) => {
                const color = ['coral', 'blue', 'green', 'purple', 'gold'][index % 5]
                const initials = client.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
                return (
                  <tr key={client.id} className="clickable-row" onClick={() => setSelectedClientId(client.id)}>
                    <td>
                      <div className="client-identity">
                        <div className={`avatar avatar-${color}`}>{initials}</div>
                        <span>
                          <strong>
                            {client.name} {client.is_demo && <span className="demo-badge">DEMO</span>}
                          </strong>
                          <small>{client.company_name}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="project-name-cell">
                        <strong>{client.client_code}</strong>
                        <small>{client.client_type}</small>
                      </div>
                    </td>
                    <td>{client.city ? `${client.city}, ` : ''}{client.country}</td>
                    <td className="muted-cell">{client.email}</td>
                    <td><span className="project-count">{client.total_projects || 0}</span></td>
                    <td>{client.last_communication_date ? dateLabel(client.last_communication_date, { month: 'short', day: 'numeric' }) : 'No activity'}</td>
                    <td>{client.assigned_employee?.full_name || 'Unassigned'}</td>
                    <td>
                      <span className={`client-status ${statusClassMap[client.status] || 'client-prospect'}`}>
                        <i />{client.status}
                      </span>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button className="icon-button" aria-label="Edit client" onClick={() => setModalClient(client)}>
                        <Edit3 size={15} />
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
              <strong>No matching clients</strong>
              <span>Try changing your filter or add a new Canadian client.</span>
            </div>
          )}
        </div>
      </section>

      {selectedClientId && (
        <ClientProfileDrawer
          clientId={selectedClientId}
          currentUser={currentUser}
          onClose={() => setSelectedClientId(null)}
          onEdit={(client) => {
            setSelectedClientId(null)
            setModalClient(client)
          }}
          onRefresh={onRefresh}
          notify={notify}
        />
      )}

      {modalClient !== null && (
        <ClientFormModal
          initial={modalClient}
          users={users}
          currentUser={currentUser}
          onClose={() => setModalClient(null)}
          onSaved={async () => {
            setModalClient(null)
            await onRefresh()
          }}
          notify={notify}
        />
      )}
    </>
  )
}

function ClientProfileDrawer({ clientId, currentUser, onClose, onEdit, onRefresh, notify }) {
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    api.getClient(clientId)
      .then((res) => { if (active) setDetail(res) })
      .catch((err) => notify(err.message))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [clientId])

  const handleArchive = async () => {
    try {
      await api.updateClient(clientId, { status: 'Archived' })
      notify('Client archived')
      await onRefresh()
      onClose()
    } catch (err) {
      notify(err.message)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm('Permanently delete this client? Clients with historical projects or logs cannot be deleted and should be archived instead.')) return
    try {
      await api.deleteClient(clientId)
      notify('Client deleted')
      await onRefresh()
      onClose()
    } catch (err) {
      notify(err.message)
    }
  }

  const client = detail?.client
  const stats = detail?.stats || {}

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="client-drawer">
        <div className="drawer-toolbar">
          <span className="eyebrow">CLIENT PROFILE {client ? `· ${client.client_code}` : ''}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            {client && (
              <>
                <button className="button button-secondary btn-xs" onClick={() => onEdit(client)}><Edit3 size={13} /> Edit</button>
                {client.status !== 'Archived' && (
                  <button className="button button-secondary btn-xs" onClick={handleArchive}><Archive size={13} /> Archive</button>
                )}
                <button className="button button-secondary btn-xs text-danger" onClick={handleDelete}><Trash2 size={13} /></button>
              </>
            )}
            <button className="icon-button" aria-label="Close" onClick={onClose}><X size={18} /></button>
          </div>
        </div>

        {loading || !client ? (
          <div className="empty-state">Loading client profile...</div>
        ) : (
          <>
            <div className="client-profile-header">
              <div className="avatar avatar-blue">
                {client.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
              </div>
              <h2>{client.name} {client.is_demo && <span className="demo-badge">DEMO</span>}</h2>
              <p>{client.company_name} · {client.client_type}</p>
              <span className={`client-status ${statusClassMap[client.status] || 'client-prospect'}`}>
                <i />{client.status}
              </span>
            </div>

            <div className="client-profile-kpis">
              <div><strong>{stats.total_projects ?? 0}</strong><span>Total projects</span></div>
              <div><strong>{stats.completed_projects ?? 0}</strong><span>Completed</span></div>
              <div><strong>{stats.ongoing_projects ?? 0}</strong><span>Ongoing</span></div>
              <div><strong>{stats.pending_projects ?? 0}</strong><span>Pending</span></div>
              <div><strong>{stats.total_conversations ?? 0}</strong><span>Conversations</span></div>
              <div><strong>{stats.last_communication_date ? dateLabel(stats.last_communication_date, { month: 'short', day: 'numeric' }) : '—'}</strong><span>Last contact</span></div>
            </div>

            <div className="client-detail-grid">
              <div><span>PRIMARY EMAIL</span><strong>{client.email}</strong></div>
              <div><span>ALTERNATIVE EMAIL</span><strong>{client.alternative_email || '—'}</strong></div>
              <div><span>LOCATION</span><strong>{client.city ? `${client.city}, ` : ''}{client.country}</strong></div>
              <div><span>PHONE</span><strong>{client.phone || '—'}</strong></div>
              <div><span>ADDRESS</span><strong>{client.company_address || '—'}</strong></div>
              <div><span>ASSIGNED EMPLOYEE</span><strong>{client.assigned_employee?.full_name || 'Unassigned'}</strong></div>
              <div><span>DATE ADDED</span><strong>{dateLabel(client.date_added)}</strong></div>
              <div><span>CLIENT ID</span><strong>{client.client_code}</strong></div>
            </div>

            <section className="client-drawer-section">
              <div className="drawer-section-heading">
                <h3>Project history</h3>
                <span>{(detail.projects || []).length}</span>
              </div>
              {(detail.projects || []).length ? detail.projects.map((p) => (
                <div className="client-project-row" key={p.id}>
                  <div>
                    <strong>{p.name}</strong>
                    <span>{p.project_code} · Deadline {dateLabel(p.deadline)}</span>
                  </div>
                  <span className="status-pill status-progress">{p.status}</span>
                </div>
              )) : <p className="muted-empty">No projects assigned yet.</p>}
            </section>

            <section className="client-drawer-section">
              <div className="drawer-section-heading">
                <h3>Communication history</h3>
                <span>{(detail.communications || []).length}</span>
              </div>
              {(detail.communications || []).length ? detail.communications.map((cm) => (
                <div className="client-project-row" key={cm.id}>
                  <div>
                    <strong>{cm.subject}</strong>
                    <span>{cm.communication_type} · {dateLabel(cm.occurred_at)} · {cm.employee?.full_name || 'Team'}</span>
                  </div>
                </div>
              )) : <p className="muted-empty">No communication logs recorded yet.</p>}
            </section>

            <section className="client-drawer-section">
              <div className="drawer-section-heading">
                <h3>Follow-up activities</h3>
                <span>{(detail.follow_ups || []).length}</span>
              </div>
              {(detail.follow_ups || []).length ? detail.follow_ups.map((fu) => (
                <div className="client-project-row" key={fu.id}>
                  <div>
                    <strong>{fu.title}</strong>
                    <span>Due {dateLabel(fu.due_date)} · {fu.assigned_employee?.full_name || 'Unassigned'}</span>
                  </div>
                  <span className="status-pill status-assigned">{fu.status}</span>
                </div>
              )) : <p className="muted-empty">No follow-ups scheduled.</p>}
            </section>

            <section className="client-drawer-section">
              <div className="drawer-section-heading">
                <h3>Synced email history (Phase 3 ready)</h3>
                <span>{(detail.emails || []).length}</span>
              </div>
              {(detail.emails || []).length ? detail.emails.map((em) => (
                <div className="client-project-row" key={em.id}>
                  <div>
                    <strong>{em.subject}</strong>
                    <span>{em.from_email} · {dateLabel(em.sent_at)}</span>
                  </div>
                </div>
              )) : <p className="muted-empty">No synced Gmail messages yet. Gmail sync will populate this automatically in Phase 3.</p>}
            </section>

            <div className="client-notes">
              <strong>Internal notes</strong>
              <p>{client.internal_notes || 'No internal notes recorded.'}</p>
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

function ClientFormModal({ initial, users, currentUser, onClose, onSaved, notify }) {
  const isEdit = Boolean(initial?.id)
  const [form, setForm] = useState({
    name: initial?.name || '',
    company_name: initial?.company_name || '',
    email: initial?.email || '',
    alternative_email: initial?.alternative_email || '',
    country: initial?.country || 'Canada',
    city: initial?.city || '',
    phone: initial?.phone || '',
    company_address: initial?.company_address || '',
    client_type: initial?.client_type || 'Corporate',
    status: initial?.status || 'Active',
    date_added: initial?.date_added || new Date().toISOString().slice(0, 10),
    assigned_employee_id:
      initial?.assigned_employee_id ||
      users[0]?.id ||
      currentUser?.id ||
      '',
    internal_notes: initial?.internal_notes || '',
  })
  const [saving, setSaving] = useState(false)

  const update = (k) => (e) => setForm((cur) => ({ ...cur, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      if (isEdit) {
        await api.updateClient(initial.id, form)
        notify('Client profile updated')
      } else {
        await api.createClient(form)
        notify('Canadian client saved to PostgreSQL')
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
            <span className="eyebrow">CLIENT MANAGEMENT</span>
            <h2>{isEdit ? `Edit ${initial.company_name}` : 'Add Canadian client'}</h2>
            <p>Stored permanently in Supabase PostgreSQL with duplicate-email protection.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="form-grid">
          <label>Client name *<input required value={form.name} onChange={update('name')} placeholder="e.g. Sophie Martin" /></label>
          <label>Company name *<input required value={form.company_name} onChange={update('company_name')} placeholder="e.g. Maple & Co. Studio" /></label>
          <label>Email address *<input required type="email" value={form.email} onChange={update('email')} placeholder="contact@company.ca" /></label>
          <label>Alternative email<input type="email" value={form.alternative_email} onChange={update('alternative_email')} placeholder="billing@company.ca" /></label>
          <label>Country *<input required value={form.country} onChange={update('country')} /></label>
          <label>City<input value={form.city} onChange={update('city')} placeholder="Toronto, Vancouver, Montreal..." /></label>
          <label>Phone number<input value={form.phone} onChange={update('phone')} placeholder="+1 (416) 555-0100" /></label>
          <label>Client type
            <select value={form.client_type} onChange={update('client_type')}>
              {CLIENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label>Client status
            <select value={form.status} onChange={update('status')}>
              {CLIENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>Assigned team member
            <select value={form.assigned_employee_id} onChange={update('assigned_employee_id')}>
              <option value="">Unassigned</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </label>
          <label>Date added<input type="date" value={form.date_added} onChange={update('date_added')} /></label>
          <label>Company address<input value={form.company_address} onChange={update('company_address')} placeholder="Street, Suite, Province" /></label>
          <label className="form-full">Internal notes<textarea rows={3} value={form.internal_notes} onChange={update('internal_notes')} placeholder="Key account context, preferences, billing notes..." /></label>
        </div>

        <div className="modal-footer">
          <span><ShieldCheck size={14} /> Saved to Supabase PostgreSQL</span>
          <div>
            <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={saving}>
              <Check size={15} /> {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Create client'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
