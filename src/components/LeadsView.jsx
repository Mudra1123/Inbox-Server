import { useState } from 'react'
import { ArrowRight, Check, Edit3, Plus, Search, ShieldCheck, Trash2, UserCheck, X } from 'lucide-react'
import { api } from '../lib/api'

const LEAD_PIPELINE = ['New Lead', 'Contacted', 'Interested', 'Negotiation', 'Converted', 'Active Client']

const dateLabel = (value) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value))
}

export function LeadsPage({ leads, users, currentUser, query, onRefresh, notify }) {
  const [stageFilter, setStageFilter] = useState('All')
  const [modalLead, setModalLead] = useState(null)
  const [busyId, setBusyId] = useState('')

  const filtered = leads.filter((l) => {
    if (stageFilter !== 'All' && l.status !== stageFilter) return false
    if (query.trim()) {
      const hay = [l.lead_code, l.contact_name, l.company_name, l.email, l.city, l.source, l.status]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(query.trim().toLowerCase())) return false
    }
    return true
  })

  const handleStatusChange = async (lead, nextStatus) => {
    setBusyId(lead.id)
    try {
      await api.updateLead(lead.id, { status: nextStatus })
      notify(`Lead ${lead.lead_code} moved to ${nextStatus}`)
      await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusyId('')
    }
  }

  const handleConvert = async (lead) => {
    setBusyId(lead.id)
    try {
      const res = await api.convertLead(lead.id)
      notify(`Lead converted into active client ${res.client?.company_name || ''}`)
      await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusyId('')
    }
  }

  const handleDelete = async (lead) => {
    if (!window.confirm(`Delete lead ${lead.contact_name} (${lead.company_name})?`)) return
    try {
      await api.deleteLead(lead.id)
      notify('Lead deleted')
      await onRefresh()
    } catch (err) {
      notify(err.message)
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">LEAD MANAGEMENT · PIPELINE</div>
          <h1>Leads & potential clients</h1>
          <p>Track Canadian prospects from initial inquiry through conversion into active clients.</p>
        </div>
        <div className="heading-actions">
          <button className="button button-primary" onClick={() => setModalLead({})}>
            <Plus size={16} /> Add lead
          </button>
        </div>
      </div>

      <div className="pipeline-strip">
        <button
          className={`pipeline-stage ${stageFilter === 'All' ? 'pipeline-stage-active' : ''}`}
          onClick={() => setStageFilter('All')}
        >
          <span>All Pipeline</span>
          <strong>{leads.length}</strong>
        </button>
        {LEAD_PIPELINE.map((stage) => (
          <button
            key={stage}
            className={`pipeline-stage ${stageFilter === stage ? 'pipeline-stage-active' : ''}`}
            onClick={() => setStageFilter(stage)}
          >
            <span>{stage}</span>
            <strong>{leads.filter((l) => l.status === stage).length}</strong>
          </button>
        ))}
      </div>

      <section className="panel table-panel">
        <div className="table-heading">
          <div>
            <h2>{stageFilter === 'All' ? 'Lead pipeline' : `${stageFilter} leads`}</h2>
            <span>{filtered.length} potential clients · New Lead → Contacted → Interested → Negotiation → Converted → Active Client</span>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>LEAD & COMPANY</th>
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
                const initials = lead.contact_name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
                const isConverted = lead.status === 'Converted' || lead.status === 'Active Client' || Boolean(lead.converted_client_id)
                return (
                  <tr key={lead.id}>
                    <td>
                      <div className="client-identity">
                        <div className={`avatar avatar-${color}`}>{initials}</div>
                        <span>
                          <strong>{lead.contact_name} {lead.is_demo && <span className="demo-badge">DEMO</span>}</strong>
                          <small>{lead.company_name} · {lead.lead_code}</small>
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
                        {LEAD_PIPELINE.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td>{lead.estimated_value != null ? `$${Number(lead.estimated_value).toLocaleString('en-CA')}` : '—'}</td>
                    <td>{dateLabel(lead.follow_up_date)}</td>
                    <td>{lead.assigned_employee?.full_name || 'Unassigned'}</td>
                    <td>
                      <div className="row-actions">
                        {!isConverted ? (
                          <button
                            className="button button-primary btn-xs"
                            disabled={busyId === lead.id}
                            onClick={() => handleConvert(lead)}
                          >
                            <UserCheck size={13} /> Convert
                          </button>
                        ) : (
                          <span className="client-status client-active"><i />Client created</span>
                        )}
                        <button className="icon-button" aria-label="Edit lead" onClick={() => setModalLead(lead)}>
                          <Edit3 size={14} />
                        </button>
                        <button className="icon-button text-danger" aria-label="Delete lead" onClick={() => handleDelete(lead)}>
                          <Trash2 size={14} />
                        </button>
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
              <strong>No leads in this stage</strong>
              <span>Add a potential client or adjust your pipeline filter.</span>
            </div>
          )}
        </div>
      </section>

      {modalLead !== null && (
        <LeadModal
          initial={modalLead}
          users={users}
          onClose={() => setModalLead(null)}
          onSaved={async () => {
            setModalLead(null)
            await onRefresh()
          }}
          notify={notify}
        />
      )}
    </>
  )
}

function LeadModal({ initial, users, onClose, onSaved, notify }) {
  const isEdit = Boolean(initial?.id)
  const [form, setForm] = useState({
    contact_name: initial?.contact_name || '',
    company_name: initial?.company_name || '',
    email: initial?.email || '',
    alternative_email: initial?.alternative_email || '',
    phone: initial?.phone || '',
    country: initial?.country || 'Canada',
    city: initial?.city || '',
    company_address: initial?.company_address || '',
    client_type: initial?.client_type || 'Corporate',
    status: initial?.status || 'New Lead',
    source: initial?.source || 'Inbound Inquiry',
    estimated_value: initial?.estimated_value ?? '',
    follow_up_date: initial?.follow_up_date || '',
    assigned_employee_id: initial?.assigned_employee_id || users[0]?.id || '',
    communication_notes: initial?.communication_notes || '',
  })
  const [saving, setSaving] = useState(false)

  const update = (k) => (e) => setForm((c) => ({ ...c, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      if (isEdit) {
        await api.updateLead(initial.id, form)
        notify('Lead updated')
      } else {
        await api.createLead(form)
        notify('Lead added to pipeline')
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
            <span className="eyebrow">LEAD MANAGEMENT</span>
            <h2>{isEdit ? `Edit lead · ${initial.lead_code}` : 'Add potential client'}</h2>
            <p>Track prospect communication notes, follow-up date, and pipeline stage.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="form-grid">
          <label>Contact name *<input required value={form.contact_name} onChange={update('contact_name')} placeholder="e.g. Chloe Bouchard" /></label>
          <label>Company name *<input required value={form.company_name} onChange={update('company_name')} placeholder="Company" /></label>
          <label>Email address *<input required type="email" value={form.email} onChange={update('email')} placeholder="contact@prospect.ca" /></label>
          <label>Phone number<input value={form.phone} onChange={update('phone')} placeholder="+1 (416) 555-0199" /></label>
          <label>Country<input value={form.country} onChange={update('country')} /></label>
          <label>City<input value={form.city} onChange={update('city')} placeholder="Toronto, Montreal..." /></label>
          <label>Lead status
            <select value={form.status} onChange={update('status')}>
              {LEAD_PIPELINE.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>Assigned employee
            <select value={form.assigned_employee_id} onChange={update('assigned_employee_id')}>
              <option value="">Unassigned</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </label>
          <label>Follow-up date<input type="date" value={form.follow_up_date} onChange={update('follow_up_date')} /></label>
          <label>Estimated value (CAD)<input type="number" min="0" step="0.01" value={form.estimated_value} onChange={update('estimated_value')} placeholder="5000" /></label>
          <label>Lead source<input value={form.source} onChange={update('source')} placeholder="Referral, Website, LinkedIn..." /></label>
          <label>Company address<input value={form.company_address} onChange={update('company_address')} placeholder="Street, Province" /></label>
          <label className="form-full">Communication notes<textarea rows={3} value={form.communication_notes} onChange={update('communication_notes')} placeholder="Initial call summary, scope interest, next steps..." /></label>
        </div>

        <div className="modal-footer">
          <span><ShieldCheck size={14} /> Pipeline: New Lead <ArrowRight size={11} /> Active Client</span>
          <div>
            <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={saving}>
              <Check size={15} /> {saving ? 'Saving...' : isEdit ? 'Save lead' : 'Add lead'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
