import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowRight, Check, Edit3, Eye, Mail, Plus, RefreshCw, Search, ShieldCheck, Trash2, UserCheck, X } from 'lucide-react'
import { api } from '../lib/api'
import { formatPortalSmartDate } from '../utils/dateFormat'

const UNIFIED_PIPELINE = [
  'New Lead',
  'Contacted',
  'Interested',
  'Negotiation',
  'Converted',
  'Active',
  'Inactive',
  'Archived',
]
const LEAD_PIPELINE = ['New Lead', 'Contacted', 'Interested', 'Negotiation', 'Converted', 'Active Client']
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

const dateLabel = (value) => formatPortalSmartDate(value)

export function validateLeadForm(form) {
  const contactName = String(form?.contact_name || '').trim()
  if (contactName.length < 2) {
    return 'Contact name is required (at least 2 characters).'
  }
  const companyName = String(form?.company_name || '').trim()
  if (companyName.length < 2) {
    return 'Company name is required (at least 2 characters).'
  }
  const email = String(form?.email || '').trim().toLowerCase()
  if (!email) {
    return 'Email address is required.'
  }
  if (!EMAIL_PATTERN.test(email)) {
    return 'Please enter a valid email address.'
  }
  const altEmail = String(form?.alternative_email || '').trim().toLowerCase()
  if (altEmail && !EMAIL_PATTERN.test(altEmail)) {
    return 'Alternative email address is invalid.'
  }
  const country = String(form?.country || '').trim()
  if (country && country.length < 2) {
    return 'Country must be at least 2 characters.'
  }
  const followUp = String(form?.follow_up_date || '').trim()
  if (followUp && !/^\d{4}-\d{2}-\d{2}$/.test(followUp)) {
    return 'Follow-up date must be in YYYY-MM-DD format.'
  }
  const rawValue = form?.estimated_value
  if (rawValue !== '' && rawValue !== null && rawValue !== undefined) {
    const parsed = Number(rawValue)
    if (!Number.isFinite(parsed) || parsed < 0) {
      return 'Estimated value must be a valid non-negative number.'
    }
  }
  return ''
}

export function buildLeadPayload(form) {
  const trimOrNull = (val) => {
    const s = String(val ?? '').trim()
    return s === '' ? null : s
  }
  const rawEst = form?.estimated_value
  const estimatedValue =
    rawEst === '' || rawEst === null || rawEst === undefined ? null : Number(rawEst)

  return {
    contact_name: String(form?.contact_name || '').trim(),
    company_name: String(form?.company_name || '').trim(),
    email: String(form?.email || '').trim().toLowerCase(),
    alternative_email: trimOrNull(form?.alternative_email)?.toLowerCase() || null,
    phone: trimOrNull(form?.phone),
    country: String(form?.country || 'Canada').trim() || 'Canada',
    city: trimOrNull(form?.city),
    company_address: trimOrNull(form?.company_address),
    client_type: String(form?.client_type || 'Corporate').trim() || 'Corporate',
    status: form?.status || 'New Lead',
    source: trimOrNull(form?.source),
    estimated_value: estimatedValue,
    follow_up_date: trimOrNull(form?.follow_up_date),
    assigned_employee_id: trimOrNull(form?.assigned_employee_id),
    communication_notes: trimOrNull(form?.communication_notes),
  }
}

export function unifyClientsAndLeadsRecords(clients = [], leads = []) {
  const convertedClientIds = new Set(
    (clients || []).map((c) => c.id).filter(Boolean)
  )
  const linkedLeadIds = new Set(
    (clients || []).map((c) => c.legacy_lead_id).filter(Boolean)
  )

  const clientEntries = (clients || []).map((c) => ({
    ...c,
    _entityKind: 'client',
    contact_name: c.name,
    record_code: c.client_code || c.lead_code,
    source: c.lead_source || 'Direct',
  }))

  const unmatchedLeadEntries = (leads || [])
    .filter((l) => {
      if (l.converted_client_id && convertedClientIds.has(l.converted_client_id)) return false
      if (linkedLeadIds.has(l.id)) return false
      return true
    })
    .map((l) => ({
      ...l,
      _entityKind: 'lead',
      name: l.contact_name,
      record_code: l.lead_code,
    }))

  return [...clientEntries, ...unmatchedLeadEntries]
}

export function LeadsPage({
  leads = [],
  clients = [],
  users = [],
  currentUser,
  query = '',
  onRefresh,
  onLeadSaved,
  notify,
}) {
  const isAdmin = currentUser?.role === 'admin'
  const [stageFilter, setStageFilter] = useState('All')
  const [localSearch, setLocalSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [detailRecord, setDetailRecord] = useState(null)
  const [modalLead, setModalLead] = useState(null)
  const [busyId, setBusyId] = useState('')

  const unifiedRecords = useMemo(
    () => unifyClientsAndLeadsRecords(clients, leads),
    [clients, leads]
  )

  const effectiveSearch = String(localSearch || query || '').trim().toLowerCase()

  const filtered = unifiedRecords.filter((rec) => {
    if (stageFilter !== 'All') {
      if (stageFilter === 'Active' && rec.status !== 'Active' && rec.status !== 'Active Client') return false
      else if (stageFilter !== 'Active' && rec.status !== stageFilter) return false
    }
    if (effectiveSearch) {
      const hay = [
        rec.record_code,
        rec.lead_code,
        rec.client_code,
        rec.contact_name,
        rec.name,
        rec.company_name,
        rec.email,
        rec.alternative_email,
        rec.city,
        rec.country,
        rec.source,
        rec.status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(effectiveSearch)) return false
    }
    return true
  })

  const handleRefreshList = async () => {
    if (!onRefresh) return
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  const handleStatusChange = async (record, nextStatus) => {
    setBusyId(record.id)
    try {
      if (record._entityKind === 'client') {
        await api.updateClient(record.id, { status: nextStatus })
      } else {
        await api.updateLead(record.id, { status: nextStatus })
      }
      notify(`${record.record_code || record.company_name} moved to ${nextStatus}`)
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusyId('')
    }
  }

  const handleConvert = async (record) => {
    setBusyId(record.id)
    try {
      if (record._entityKind === 'client') {
        await api.updateClient(record.id, { status: 'Active' })
        notify(`${record.company_name} marked Active client`)
      } else {
        const res = await api.convertLead(record.id)
        notify(`Lead converted into active client ${res.client?.company_name || ''}`)
      }
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusyId('')
    }
  }

  const handleDelete = async (record) => {
    if (!window.confirm(`Delete ${record.contact_name || record.name} (${record.company_name})?`)) return
    try {
      if (record._entityKind === 'client') {
        await api.deleteClient(record.id)
      } else {
        await api.deleteLead(record.id)
      }
      notify('Record deleted')
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">UNIFIED CRM · CLIENTS &amp; LEADS</div>
          <h1>Clients &amp; Leads</h1>
          <p>Manage prospects, assigned Canadian clients, pipeline stages, and follow-ups in one unified directory.</p>
        </div>
        <div className="heading-actions">
          {onRefresh && (
            <button type="button" className="button button-secondary" onClick={handleRefreshList} disabled={refreshing}>
              <RefreshCw size={15} className={refreshing ? 'spin-icon' : ''} /> Refresh
            </button>
          )}
          <button type="button" className="button button-primary" onClick={() => setModalLead({})}>
            <Plus size={16} /> Add client / lead
          </button>
        </div>
      </div>

      <div className="pipeline-strip">
        <button
          type="button"
          className={`pipeline-stage ${stageFilter === 'All' ? 'pipeline-stage-active' : ''}`}
          onClick={() => setStageFilter('All')}
        >
          <span>All Records</span>
          <strong>{unifiedRecords.length}</strong>
        </button>
        {UNIFIED_PIPELINE.map((stage) => (
          <button
            type="button"
            key={stage}
            className={`pipeline-stage ${stageFilter === stage ? 'pipeline-stage-active' : ''}`}
            onClick={() => setStageFilter(stage)}
          >
            <span>{stage}</span>
            <strong>
              {unifiedRecords.filter((l) =>
                stage === 'Active' ? (l.status === 'Active' || l.status === 'Active Client') : l.status === stage
              ).length}
            </strong>
          </button>
        ))}
      </div>

      <section className="panel table-panel">
        <div className="table-heading">
          <div>
            <h2>{stageFilter === 'All' ? 'Unified Clients & Leads' : `${stageFilter} records`}</h2>
            <span>{filtered.length} client &amp; prospect records · Single canonical pipeline</span>
          </div>
          <label className="cmail-search-box" style={{ minWidth: 250 }}>
            <Search size={14} />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search by client name or email..."
              aria-label="Search clients and leads by name or email"
            />
          </label>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>CLIENT / PROSPECT</th>
                <th>CONTACT</th>
                <th>STAGE</th>
                <th>EST. VALUE</th>
                <th>FOLLOW-UP</th>
                <th>OWNER</th>
                <th>ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead, idx) => {
                const color = ['purple', 'blue', 'coral', 'gold', 'green'][idx % 5]
                const initials = String(lead.contact_name || lead.name || lead.company_name || 'CL')
                  .split(/\s+/)
                  .filter(Boolean)
                  .map((w) => w[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase()
                const isClientActive =
                  lead._entityKind === 'client' && (lead.status === 'Active' || lead.status === 'Inactive' || lead.status === 'Archived')
                const isConverted =
                  isClientActive ||
                  lead.status === 'Converted' ||
                  lead.status === 'Active Client' ||
                  Boolean(lead.converted_client_id)
                const stageChoices = lead._entityKind === 'client' ? UNIFIED_PIPELINE : LEAD_PIPELINE
                return (
                  <tr key={`${lead._entityKind || 'lead'}-${lead.id}`}>
                    <td>
                      <div className="client-identity">
                        <div className={`avatar avatar-${color}`}>{initials}</div>
                        <span>
                          <button
                            type="button"
                            className="text-button"
                            style={{ padding: 0, textAlign: 'left', fontWeight: 600 }}
                            onClick={() => setDetailRecord(lead)}
                          >
                            {lead.contact_name || lead.name} {lead.is_demo && <span className="demo-badge">DEMO</span>}
                          </button>
                          <small>{lead.company_name} · {lead.record_code || lead.lead_code || lead.client_code}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="project-name-cell">
                        <strong>{lead.email}</strong>
                        <small>{lead.city ? `${lead.city}, ` : ''}{lead.country} {lead.phone ? `· ${lead.phone}` : ''}</small>
                      </div>
                    </td>
                    <td>
                      <select
                        className="inline-select"
                        disabled={busyId === lead.id}
                        value={lead.status}
                        onChange={(e) => handleStatusChange(lead, e.target.value)}
                      >
                        {stageChoices.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td>{lead.estimated_value != null ? `$${Number(lead.estimated_value).toLocaleString('en-CA')}` : '—'}</td>
                    <td>{dateLabel(lead.follow_up_date)}</td>
                    <td>{lead.assigned_employee?.full_name || 'Unassigned'}</td>
                    <td>
                      <div className="row-actions">
                        {!isConverted ? (
                          <button
                            type="button"
                            className="button button-primary btn-xs"
                            disabled={busyId === lead.id}
                            onClick={() => handleConvert(lead)}
                          >
                            <UserCheck size={13} /> Convert
                          </button>
                        ) : (
                          <span className="client-status client-active"><i />Active Client</span>
                        )}
                        <button type="button" className="icon-button" aria-label="View client details" title="View client details" onClick={() => setDetailRecord(lead)}>
                          <Eye size={14} />
                        </button>
                        <button type="button" className="icon-button" aria-label="Edit client or lead" onClick={() => setModalLead(lead)}>
                          <Edit3 size={14} />
                        </button>
                        {isAdmin && (
                          <button type="button" className="icon-button text-danger" aria-label="Delete client or lead" onClick={() => handleDelete(lead)}>
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="empty-state">
              <Search size={24} />
              <strong>No records in this stage</strong>
              <span>Add a client or prospect, or adjust your pipeline filter.</span>
            </div>
          )}
        </div>
      </section>

      {detailRecord && (
        <ClientDetailDrawer
          record={detailRecord}
          onClose={() => setDetailRecord(null)}
          notify={notify}
        />
      )}

      {modalLead !== null && (
        <LeadModal
          initial={modalLead}
          users={users}
          currentUser={currentUser}
          onClose={() => setModalLead(null)}
          onSaved={async (savedLead) => {
            if (onLeadSaved && savedLead) onLeadSaved(savedLead)
            setModalLead(null)
            if (onRefresh) {
              const refreshRes = await onRefresh()
              if (refreshRes && refreshRes.ok === false) {
                notify(`Saved, but refreshing workspace failed: ${refreshRes.error || 'Please refresh.'}`)
              }
            }
          }}
          notify={notify}
        />
      )}
    </>
  )
}

export function LeadModal({ initial, users = [], currentUser, onClose, onSaved, notify, submitLead }) {
  const isEdit = Boolean(initial?.id)
  const isAdmin = currentUser?.role === 'admin'
  const activeUsers = useMemo(
    () => (users || []).filter((u) => u.is_active !== false),
    [users]
  )
  const defaultAssignee = isAdmin
    ? (initial?.assigned_employee_id ||
        (currentUser?.is_active !== false ? currentUser?.id : '') ||
        activeUsers[0]?.id ||
        '')
    : (initial?.assigned_employee_id || currentUser?.id || '')

  const [form, setForm] = useState({
    contact_name: initial?.contact_name || initial?.name || '',
    company_name: initial?.company_name || '',
    email: initial?.email || '',
    alternative_email: initial?.alternative_email || '',
    phone: initial?.phone || '',
    country: initial?.country || 'Canada',
    city: initial?.city || '',
    company_address: initial?.company_address || '',
    client_type: initial?.client_type || 'Corporate',
    status: initial?.status || 'New Lead',
    source: initial?.source || initial?.lead_source || 'Inbound Inquiry',
    estimated_value: initial?.estimated_value ?? '',
    follow_up_date: initial?.follow_up_date || '',
    assigned_employee_id: defaultAssignee,
    communication_notes: initial?.communication_notes || initial?.internal_notes || '',
  })
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const submittingRef = useRef(false)

  const update = (k) => (e) => {
    setFormError('')
    setForm((c) => ({ ...c, [k]: e.target.value }))
  }

  const submit = async (e) => {
    if (e) {
      e.preventDefault()
      e.stopPropagation()
    }
    if (submittingRef.current || saving) return

    const validationError = validateLeadForm(form)
    if (validationError) {
      setFormError(validationError)
      if (notify) notify(validationError)
      return
    }

    const payload = buildLeadPayload(form)
    submittingRef.current = true
    setSaving(true)
    setFormError('')
    try {
      let res
      if (submitLead) {
        res = await submitLead(payload, { isEdit, id: initial?.id })
      } else if (isEdit && initial?._entityKind === 'client') {
        res = await api.updateClient(initial.id, {
          name: payload.contact_name,
          company_name: payload.company_name,
          email: payload.email,
          alternative_email: payload.alternative_email,
          phone: payload.phone,
          country: payload.country,
          city: payload.city,
          company_address: payload.company_address,
          client_type: payload.client_type,
          status: payload.status,
          lead_source: payload.source,
          estimated_value: payload.estimated_value,
          follow_up_date: payload.follow_up_date,
          assigned_employee_id: payload.assigned_employee_id,
          internal_notes: payload.communication_notes,
        })
      } else if (isEdit) {
        res = await api.updateLead(initial.id, payload)
      } else {
        res = await api.createClient({
          name: payload.contact_name,
          company_name: payload.company_name,
          email: payload.email,
          alternative_email: payload.alternative_email,
          phone: payload.phone,
          country: payload.country,
          city: payload.city,
          company_address: payload.company_address,
          client_type: payload.client_type,
          status: payload.status,
          lead_source: payload.source,
          estimated_value: payload.estimated_value,
          follow_up_date: payload.follow_up_date,
          assigned_employee_id: payload.assigned_employee_id,
          internal_notes: payload.communication_notes,
        })
      }
      if (notify) notify(isEdit ? 'Record updated' : 'Record added to Clients & Leads')
      await onSaved(res?.client || res?.lead || null)
    } catch (err) {
      const msg = err?.message || 'Unable to save lead. Please try again.'
      setFormError(msg)
      if (notify) notify(msg)
    } finally {
      submittingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lead-modal-title"
      onMouseDown={(e) => {
        if (!saving && e.target === e.currentTarget) onClose()
      }}
    >
      <form className="form-modal" onSubmit={submit} noValidate>
        <div className="modal-heading">
          <div>
            <span className="eyebrow">UNIFIED CRM · CLIENTS &amp; LEADS</span>
            <h2 id="lead-modal-title">
              {isEdit
                ? `Edit record · ${initial.record_code || initial.client_code || initial.lead_code || initial.company_name}`
                : 'Add client / prospect'}
            </h2>
            <p>Track client details, communication notes, follow-up date, and pipeline stage.</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close lead modal" onClick={onClose} disabled={saving}>
            <X size={18} />
          </button>
        </div>

        {formError && (
          <div className="cmail-alert-error" role="alert" style={{ marginBottom: 14 }}>
            <AlertCircle size={15} style={{ flex: 'none' }} />
            <span>{formError}</span>
          </div>
        )}

        <div className="form-grid">
          <label>Contact name *<input required value={form.contact_name} onChange={update('contact_name')} placeholder="e.g. Chloe Bouchard" disabled={saving} /></label>
          <label>Company name *<input required value={form.company_name} onChange={update('company_name')} placeholder="Company" disabled={saving} /></label>
          <label>Email address *<input required type="email" value={form.email} onChange={update('email')} placeholder="contact@prospect.ca" disabled={saving} /></label>
          <label>Phone number<input value={form.phone} onChange={update('phone')} placeholder="+1 (416) 555-0199" disabled={saving} /></label>
          <label>Country<input value={form.country} onChange={update('country')} disabled={saving} /></label>
          <label>City<input value={form.city} onChange={update('city')} placeholder="Toronto, Montreal..." disabled={saving} /></label>
          <label>Lead status
            <select value={form.status} onChange={update('status')} disabled={saving}>
              {(initial?._entityKind === 'client' ? UNIFIED_PIPELINE : LEAD_PIPELINE).map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>Assigned employee
            <select value={form.assigned_employee_id} onChange={update('assigned_employee_id')} disabled={saving || !isAdmin}>
              {isAdmin && <option value="">Unassigned (defaults to you)</option>}
              {activeUsers.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </label>
          <label>Follow-up date<input type="date" value={form.follow_up_date} onChange={update('follow_up_date')} disabled={saving} /></label>
          <label>Estimated value (CAD)<input type="number" min="0" step="0.01" value={form.estimated_value} onChange={update('estimated_value')} placeholder="5000" disabled={saving} /></label>
          <label>Lead source<input value={form.source} onChange={update('source')} placeholder="Referral, Website, LinkedIn..." disabled={saving} /></label>
          <label>Company address<input value={form.company_address} onChange={update('company_address')} placeholder="Street, Province" disabled={saving} /></label>
          <label className="form-full">Communication notes<textarea rows={3} value={form.communication_notes} onChange={update('communication_notes')} placeholder="Initial call summary, scope interest, next steps..." disabled={saving} /></label>
        </div>

        <div className="modal-footer">
          <span><ShieldCheck size={14} /> Pipeline: New Lead <ArrowRight size={11} /> Active Client</span>
          <div>
            <button type="button" className="button button-secondary" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={saving}>
              <Check size={15} /> {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Add record'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}

export function ClientDetailDrawer({ record, onClose, notify }) {
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(record?._entityKind === 'client')

  useEffect(() => {
    if (!record?.id || record._entityKind !== 'client') {
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    api
      .getClient(record.id)
      .then((res) => {
        if (active) setDetail(res)
      })
      .catch((err) => {
        if (active && notify) notify(err.message || 'Unable to load client details')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [record?.id, record?._entityKind, notify])

  const client = detail?.client || record
  const conversations = detail?.conversations || []
  const projects = detail?.projects || []
  const stats = detail?.stats || {}

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="client-detail-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <aside className="email-drawer">
        <div className="drawer-toolbar">
          <span className="eyebrow">CLIENT RECORD · {client.client_code || client.record_code || client.lead_code}</span>
          <button type="button" className="icon-button" aria-label="Close client details" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="drawer-message">
          <div className="message-label">
            <span className="demo-tag">{client.status}</span>
            {client.is_demo && <span className="demo-badge">DEMO</span>}
          </div>
          <h2 id="client-detail-title">{client.name || client.contact_name}</h2>
          <p className="muted-empty" style={{ marginBottom: 12 }}>
            {client.company_name} · {client.email}
          </p>

          <div className="message-details">
            <span><b>Country / City</b> {[client.city, client.country].filter(Boolean).join(', ') || '—'}</span>
            <span><b>Client Type</b> {client.client_type || 'Corporate'}</span>
            <span><b>Assigned Owner</b> {client.assigned_employee?.full_name || 'Unassigned'}</span>
            {client.internal_notes && <span><b>Notes</b> {client.internal_notes}</span>}
          </div>

          {loading ? (
            <div className="empty-state">Loading linked conversations &amp; projects...</div>
          ) : (
            <>
              <div className="drawer-subpanel">
                <h3>
                  <Mail size={14} style={{ display: 'inline', marginRight: 6 }} />
                  Linked Email Conversations ({stats.email_thread_count ?? conversations.length})
                </h3>
                {conversations.length > 0 ? (
                  conversations.map((cv) => (
                    <div key={cv.id} className="client-project-row" style={{ alignItems: 'flex-start', gap: 10 }}>
                      <div>
                        <strong>{cv.subject}</strong>
                        <span>
                          {cv.message_count ?? 0} message(s) · {dateLabel(cv.last_message_at)}
                          {cv.gmail_thread_id ? ` · ${cv.gmail_thread_id}` : client.is_demo ? ' · Local demo thread' : ''}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="muted-empty">No linked email conversations yet.</p>
                )}
              </div>

              <div className="drawer-subpanel">
                <h3>Projects ({projects.length})</h3>
                {projects.length > 0 ? (
                  projects.map((p) => (
                    <div key={p.id} className="client-project-row">
                      <strong>{p.project_code} — {p.name}</strong>
                      <span className="status-pill status-progress">{p.status}</span>
                    </div>
                  ))
                ) : (
                  <p className="muted-empty">No projects linked to this client.</p>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  )
}
