import { useMemo, useState } from 'react'
import {
  AlertCircle, BriefcaseBusiness, CalendarDays, ChevronDown, ChevronUp, Edit3, Eye,
  HardDrive, Mail, Plus, Power, Search, ShieldCheck, Trash2, Users, X,
} from 'lucide-react'
import { api } from '../lib/api'
import { PasswordInput } from './PasswordInput'
import { formatPortalSmartDate } from '../utils/dateFormat'
import {
  buildCompanyEmailFromLocalPart,
  COMPANY_MAIL_DOMAIN,
  extractCompanyEmailLocalPart,
  formatMailBytes,
  sanitizeCompanyEmailLocalPartInput,
} from './mail/mailUtils'

function isCompanyDomainEmail(email) {
  return String(email || '').trim().toLowerCase().endsWith(`@${COMPANY_MAIL_DOMAIN}`)
}

function formatDate(value) {
  const label = formatPortalSmartDate(value)
  return label === '—' ? '' : label
}

function getInitials(name, email) {
  const src = String(name || email || 'EM').trim()
  const parts = src.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return src.slice(0, 2).toUpperCase()
}

export function EmployeesPage({
  users = [],
  projects = [],
  mailboxes = [],
  ownMailbox = null,
  ownMailboxStorage = null,
  currentUser,
  query = '',
  initialExpandedIds = [],
  onRefresh,
  onOpenCompanyMail,
  onOpenEmployeeProjects,
  notify,
}) {
  const isAdmin = currentUser?.role === 'admin'
  const [statusFilter, setStatusFilter] = useState('All')
  const [designationFilter, setDesignationFilter] = useState('All')
  const [localSearch, setLocalSearch] = useState('')
  const [expandedIds, setExpandedIds] = useState(() => new Set(initialExpandedIds))
  const [detailTarget, setDetailTarget] = useState(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [createError, setCreateError] = useState('')
  const [newEmployee, setNewEmployee] = useState({
    full_name: '',
    portal_id: '',
    personal_email: '',
    email: '',
    job_title: '',
    password: '',
    is_active: false,
    provision_mailbox: false,
  })
  const [editTarget, setEditTarget] = useState(null)
  const [editError, setEditError] = useState('')
  const [editForm, setEditForm] = useState({
    full_name: '',
    portal_id: '',
    personal_email: '',
    email: '',
    job_title: '',
    password: '',
  })
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteError, setDeleteError] = useState('')
  const [busy, setBusy] = useState(false)

  const mailboxByUserId = useMemo(() => {
    const map = new Map()
    for (const mb of mailboxes || []) {
      if (mb?.user_id) map.set(mb.user_id, mb)
    }
    if (ownMailbox?.user_id) {
      const existing = map.get(ownMailbox.user_id)
      map.set(ownMailbox.user_id, {
        ...ownMailbox,
        ...existing,
        storage: existing?.storage || ownMailboxStorage || null,
      })
    }
    return map
  }, [mailboxes, ownMailbox, ownMailboxStorage])

  const projectsByEmployee = useMemo(() => {
    const map = new Map()
    for (const p of projects || []) {
      if (p?.assigned_employee_id) {
        const list = map.get(p.assigned_employee_id) || []
        list.push(p)
        map.set(p.assigned_employee_id, list)
      }
    }
    return map
  }, [projects])

  const designations = useMemo(() => {
    const set = new Set()
    for (const u of users || []) {
      const title = String(u.job_title || '').trim()
      if (title) set.add(title)
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [users])

  const effectiveSearch = (localSearch || query || '').trim().toLowerCase()

  const filtered = (users || []).filter((emp) => {
    if (statusFilter === 'Active' && !emp.is_active) return false
    if (statusFilter === 'Inactive' && emp.is_active) return false
    if (designationFilter !== 'All' && (emp.job_title || '') !== designationFilter) return false
    if (effectiveSearch) {
      const mb = mailboxByUserId.get(emp.id)
      const haystack = [
        emp.full_name,
        emp.email,
        emp.job_title,
        emp.department,
        mb?.email_address,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(effectiveSearch)) return false
    }
    return true
  })

  const inactiveUsers = (users || []).filter((u) => !u.is_active)
  const activeCount = (users || []).length - inactiveUsers.length
  const inactiveCount = inactiveUsers.length

  const toggleExpand = (empId) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(empId)) next.delete(empId)
      else next.add(empId)
      return next
    })
  }

  const handleCreateEmployee = async (e) => {
    e.preventDefault()
    setCreateError('')
    const built = buildCompanyEmailFromLocalPart(newEmployee.email, COMPANY_MAIL_DOMAIN)
    if (!built.valid) {
      setCreateError(built.error)
      notify(built.error)
      return
    }
    const cleanPortalId = newEmployee.portal_id.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(cleanPortalId)) {
      const msg = 'Portal ID must be 3–32 characters (letters, numbers, ".", "_", "-") and start with a letter or number.'
      setCreateError(msg)
      notify(msg)
      return
    }
    const cleanPersonalEmail = newEmployee.personal_email.trim().toLowerCase()
    if (!cleanPersonalEmail || cleanPersonalEmail === built.email) {
      const msg = 'Provide a valid personal email different from the @tejaskpai.com company address.'
      setCreateError(msg)
      notify(msg)
      return
    }
    setBusy(true)
    try {
      const createPayload = {
        full_name: newEmployee.full_name.trim(),
        portal_id: cleanPortalId,
        personal_email: cleanPersonalEmail,
        email: built.email,
        job_title: newEmployee.job_title.trim() || null,
        is_active: Boolean(newEmployee.is_active),
        provision_mailbox: Boolean(newEmployee.is_active && newEmployee.provision_mailbox),
      }
      if (newEmployee.password) {
        createPayload.password = newEmployee.password
      }
      const res = await api.createUser(createPayload)
      setNewEmployee({
        full_name: '',
        portal_id: '',
        personal_email: '',
        email: '',
        job_title: '',
        password: '',
        is_active: false,
        provision_mailbox: false,
      })
      setCreateOpen(false)
      const deliveryStatus = res?.delivery?.status
      notify(
        deliveryStatus === 'pending_approval'
          ? 'Employee created. Setup email queued (pending external provider approval).'
          : 'Employee account created'
      )
      if (onRefresh) await onRefresh()
    } catch (err) {
      const msg = err.message || 'Unable to create employee account'
      setCreateError(msg)
      notify(msg)
    } finally {
      setBusy(false)
    }
  }

  const handleSaveEdit = async (e) => {
    e.preventDefault()
    if (!editTarget) return
    setEditError('')
    const origEmail = String(editTarget.email || '').trim().toLowerCase()
    const rawLocal = editForm.email.trim()
    let nextEmail = origEmail
    if (rawLocal) {
      const built = buildCompanyEmailFromLocalPart(rawLocal, COMPANY_MAIL_DOMAIN)
      if (!built.valid) {
        setEditError(built.error)
        notify(built.error)
        return
      }
      nextEmail = built.email
    } else if (isCompanyDomainEmail(origEmail)) {
      const msg = 'Company email username is required.'
      setEditError(msg)
      notify(msg)
      return
    }
    setBusy(true)
    try {
      const payload = {
        full_name: editForm.full_name.trim(),
        job_title: editForm.job_title.trim() || null,
      }
      if (editForm.portal_id.trim()) {
        payload.portal_id = editForm.portal_id.trim().toLowerCase()
      }
      if (editForm.personal_email.trim()) {
        payload.personal_email = editForm.personal_email.trim().toLowerCase()
      }
      if (nextEmail && nextEmail !== origEmail) {
        payload.email = nextEmail
      }
      if (editForm.password) {
        payload.password = editForm.password
      }
      await api.updateUser(editTarget.id, payload)
      setEditTarget(null)
      notify('Employee details updated')
      if (onRefresh) await onRefresh()
    } catch (err) {
      const msg = err.message || 'Failed to update employee details'
      setEditError(msg)
      notify(msg)
    } finally {
      setBusy(false)
    }
  }

  const handleRetryWelcomeEmail = async (emp) => {
    setBusy(true)
    try {
      const res = await api.retryWelcomeEmail(emp.id)
      notify(
        res?.delivery?.status === 'pending_approval'
          ? 'Setup delivery recorded as pending external email provider approval.'
          : 'Onboarding setup delivery updated'
      )
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message || 'Unable to retry onboarding delivery')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setDeleteError('')
    setBusy(true)
    try {
      await api.deleteUser(deleteTarget.id)
      notify(`Deleted account for ${deleteTarget.full_name}`)
      setDeleteTarget(null)
      if (onRefresh) await onRefresh()
    } catch (err) {
      const msg = err.message || 'Unable to delete employee account'
      setDeleteError(msg)
      notify(msg)
    } finally {
      setBusy(false)
    }
  }

  const handleDeactivateFromDelete = async () => {
    if (!deleteTarget) return
    setDeleteError('')
    setBusy(true)
    try {
      await api.updateUser(deleteTarget.id, { is_active: false })
      notify(`${deleteTarget.full_name} deactivated safely (historical records preserved)`)
      setDeleteTarget(null)
      if (onRefresh) await onRefresh()
    } catch (err) {
      const msg = err.message || 'Unable to deactivate employee account'
      setDeleteError(msg)
      notify(msg)
    } finally {
      setBusy(false)
    }
  }

  const handleToggleActive = async (emp) => {
    setBusy(true)
    try {
      await api.updateUser(emp.id, { is_active: !emp.is_active })
      notify(emp.is_active ? `${emp.full_name} deactivated` : `${emp.full_name} activated`)
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message || 'Unable to change employee status')
    } finally {
      setBusy(false)
    }
  }

  const detailMailbox = detailTarget ? mailboxByUserId.get(detailTarget.id) || null : null
  const detailProjects = detailTarget ? projectsByEmployee.get(detailTarget.id) || [] : []

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">TEAM &amp; DIRECTORY</div>
          <div className="emp-title-row">
            <h1>Employees</h1>
            <span className="emp-total-pill">{users.length} Total Employees</span>
          </div>
          <p>Manage employee profiles, designations, mailboxes, and account status.</p>
        </div>
        <div className="heading-actions">
          {isAdmin && (
            <button type="button" className="button button-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} /> Add Employee
            </button>
          )}
        </div>
      </div>

      <div className="emp-toolbar panel">
        <div className="crm-tabs" style={{ marginBottom: 0 }}>
          {[
            { key: 'All', label: `All Employees (${users.length})` },
            { key: 'Active', label: `Active (${activeCount})` },
            { key: 'Inactive', label: `Inactive (${inactiveCount})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`crm-tab ${statusFilter === tab.key ? 'crm-tab-active' : ''}`}
              onClick={() => setStatusFilter(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="emp-toolbar-filters">
          <label className="cmail-search-box emp-search-box">
            <Search size={14} />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search employees..."
            />
          </label>
          <select
            className="filter-select"
            value={designationFilter}
            onChange={(e) => setDesignationFilter(e.target.value)}
            aria-label="Filter by designation"
          >
            <option value="All">All designations</option>
            {designations.map((title) => (
              <option key={title} value={title}>{title}</option>
            ))}
          </select>
        </div>
      </div>

      {isAdmin && inactiveUsers.length > 0 && (
        <div
          className="panel"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '12px 16px',
            marginBottom: 16,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <ShieldCheck size={16} />
            <span>
              <strong>{inactiveUsers.length}</strong> employee account{inactiveUsers.length === 1 ? '' : 's'} inactive or pending Admin activation. Expand an employee card and click <strong>Activate Account</strong> to approve access individually.
            </span>
          </div>
          <button
            type="button"
            className="button button-secondary btn-xs"
            onClick={() => setStatusFilter('Inactive')}
          >
            View Inactive ({inactiveUsers.length})
          </button>
        </div>
      )}

      {filtered.length > 0 ? (
        <section className="emp-cards-grid" aria-label="Employee cards">
          {filtered.map((emp) => {
            const mb = mailboxByUserId.get(emp.id) || null
            const hasCompanyEmail = Boolean(mb?.email_address) || isCompanyDomainEmail(emp.email)
            const companyEmail = mb?.email_address || (hasCompanyEmail ? emp.email : `Pending @${COMPANY_MAIL_DOMAIN}`)
            const empProjects = projectsByEmployee.get(emp.id) || []
            const isExpanded = expandedIds.has(emp.id)
            const joiningDate = formatDate(emp.created_at)
            const department = String(emp.department || '').trim()
            const contactNumber = String(emp.phone || emp.contact_number || '').trim()
            const designation = String(emp.job_title || '').trim()
            const storageInfo = mb?.storage || null
            const storageLabel =
              mb && storageInfo
                ? `${mb.status} (${formatMailBytes(storageInfo.used_bytes)} / ${formatMailBytes(storageInfo.quota_bytes)})`
                : mb
                  ? mb.status
                  : null

            return (
              <article key={emp.id} className={`panel emp-card ${isExpanded ? 'emp-card-expanded' : ''}`}>
                <button
                  type="button"
                  className="emp-card-header"
                  aria-expanded={isExpanded}
                  onClick={() => toggleExpand(emp.id)}
                >
                  <div className="emp-card-avatar">
                    {emp.avatar_initials || getInitials(emp.full_name, emp.email)}
                  </div>
                  <div className="emp-card-identity">
                    <div className="emp-card-name-row">
                      <strong>{emp.full_name}</strong>
                      <span className={`client-status ${emp.is_active ? 'client-active' : 'emp-status-inactive'}`}>
                        <i />{emp.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    {designation && <div className="emp-card-role">{designation}</div>}
                    <div className="emp-card-email" title={companyEmail}>
                      <Mail size={12} />
                      <span>{companyEmail}</span>
                    </div>
                  </div>
                  <span className="emp-expand-chevron" aria-hidden="true">
                    {isExpanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                  </span>
                </button>

                {isExpanded && (
                  <div className="emp-card-body">
                    <div className="emp-card-details-grid">
                      <div className="emp-detail-item">
                        <span>Role</span>
                        <strong style={{ textTransform: 'capitalize' }}>{emp.role || 'employee'}</strong>
                      </div>
                      <div className="emp-detail-item">
                        <span>Portal ID</span>
                        <strong>{emp.portal_id || 'Not assigned'}</strong>
                      </div>
                      {emp.personal_email && (
                        <div className="emp-detail-item">
                          <span>Personal Email</span>
                          <strong title={emp.personal_email}>{emp.personal_email}</strong>
                        </div>
                      )}
                      {joiningDate && (
                        <div className="emp-detail-item">
                          <span>Created Date</span>
                          <strong>{joiningDate}</strong>
                        </div>
                      )}
                      {department && (
                        <div className="emp-detail-item">
                          <span>Department</span>
                          <strong>{department}</strong>
                        </div>
                      )}
                      {designation && (
                        <div className="emp-detail-item">
                          <span>Designation</span>
                          <strong>{designation}</strong>
                        </div>
                      )}
                      <div className="emp-detail-item">
                        <span>Company Email</span>
                        <strong title={companyEmail}>{companyEmail}</strong>
                      </div>
                      {contactNumber && (
                        <div className="emp-detail-item">
                          <span>Contact Number</span>
                          <strong>{contactNumber}</strong>
                        </div>
                      )}
                      <div className="emp-detail-item">
                        <span>Assigned Projects</span>
                        <strong>{empProjects.length}</strong>
                      </div>
                      <div className="emp-detail-item">
                        <span>Onboarding Email</span>
                        <strong>
                          {emp.onboarding_delivery?.status === 'pending_approval'
                            ? 'Pending external approval'
                            : emp.onboarding_delivery?.status || 'Not sent'}
                        </strong>
                      </div>
                      <div className="emp-detail-item emp-detail-item-full">
                        <span>Mailbox Provisioning &amp; Storage</span>
                        <strong style={{ textTransform: 'capitalize' }}>
                          <HardDrive size={12} style={{ display: 'inline', marginRight: 4, verticalAlign: '-1px' }} />
                          {storageLabel || 'Not provisioned yet'}
                        </strong>
                      </div>
                    </div>

                    <div className="emp-card-actions">
                      {isAdmin && (
                        <button
                          type="button"
                          className="button button-secondary btn-xs"
                          disabled={busy}
                          onClick={() => {
                            setEditError('')
                            setEditTarget(emp)
                            setEditForm({
                              full_name: emp.full_name || '',
                              portal_id: emp.portal_id || '',
                              personal_email: emp.personal_email || '',
                              email: extractCompanyEmailLocalPart(emp.email, COMPANY_MAIL_DOMAIN),
                              job_title: emp.job_title || '',
                              password: '',
                            })
                          }}
                        >
                          <Edit3 size={12} /> Edit Employee
                        </button>
                      )}
                      {isAdmin && emp.personal_email && emp.is_active && (
                        <button
                          type="button"
                          className="button button-secondary btn-xs"
                          disabled={busy}
                          onClick={() => handleRetryWelcomeEmail(emp)}
                        >
                          <Mail size={12} /> Retry Setup Email
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button-secondary btn-xs"
                        onClick={() => setDetailTarget(emp)}
                      >
                        <Eye size={12} /> View Details
                      </button>
                      <button
                        type="button"
                        className="button button-secondary btn-xs"
                        onClick={() =>
                          onOpenEmployeeProjects ? onOpenEmployeeProjects(emp) : setDetailTarget(emp)
                        }
                      >
                        <BriefcaseBusiness size={12} /> View Assigned Projects
                      </button>
                      {onOpenCompanyMail && (
                        <button
                          type="button"
                          className="button button-primary btn-xs"
                          onClick={onOpenCompanyMail}
                        >
                          <Mail size={12} /> Open Company Mailbox
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          className={`button btn-xs ${emp.is_active ? 'button-secondary text-danger' : 'button-secondary'}`}
                          disabled={busy || emp.id === currentUser?.id}
                          title={emp.id === currentUser?.id ? 'You cannot deactivate your own active account' : undefined}
                          onClick={() => handleToggleActive(emp)}
                        >
                          <Power size={12} /> {emp.is_active ? 'Deactivate Account' : 'Activate Account'}
                        </button>
                      )}
                      {isAdmin && emp.id !== currentUser?.id && (
                        <button
                          type="button"
                          className="button button-secondary btn-xs text-danger"
                          disabled={busy}
                          onClick={() => {
                            setDeleteError('')
                            setDeleteTarget(emp)
                          }}
                        >
                          <Trash2 size={12} /> Delete Account
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </section>
      ) : (
        <div className="panel empty-state">
          <Users size={24} />
          <strong>No employees match this filter</strong>
          <span>Try clearing the search term or switching the status or designation filter.</span>
        </div>
      )}

      {/* Employee Details Modal */}
      {detailTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="emp-detail-title">
          <div className="form-modal" style={{ maxWidth: 520 }}>
            <div className="modal-heading">
              <div className="emp-name-cell">
                <div className="emp-card-avatar">
                  {detailTarget.avatar_initials || getInitials(detailTarget.full_name, detailTarget.email)}
                </div>
                <div>
                  <h2 id="emp-detail-title" style={{ margin: 0 }}>{detailTarget.full_name}</h2>
                  {detailTarget.job_title && <p>{detailTarget.job_title}</p>}
                </div>
              </div>
              <button type="button" className="icon-button" aria-label="Close details" onClick={() => setDetailTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="emp-detail-meta">
              <div>
                <span>Account Status</span>
                <strong>{detailTarget.is_active ? 'Active' : 'Inactive'}</strong>
              </div>
              <div>
                <span>Company Email</span>
                <strong>
                  {detailMailbox?.email_address ||
                    (isCompanyDomainEmail(detailTarget.email)
                      ? detailTarget.email
                      : `Pending @${COMPANY_MAIL_DOMAIN}`)}
                </strong>
              </div>
              {!detailMailbox?.email_address && !isCompanyDomainEmail(detailTarget.email) && (
                <div>
                  <span>Workspace Login</span>
                  <strong>{detailTarget.email}</strong>
                </div>
              )}
              {detailTarget.department && (
                <div>
                  <span>Department</span>
                  <strong>{detailTarget.department}</strong>
                </div>
              )}
              {(detailTarget.phone || detailTarget.contact_number) && (
                <div>
                  <span>Contact Number</span>
                  <strong>{detailTarget.phone || detailTarget.contact_number}</strong>
                </div>
              )}
              {formatDate(detailTarget.created_at) && (
                <div>
                  <span>Joining Date</span>
                  <strong>
                    <CalendarDays size={12} style={{ display: 'inline', marginRight: 4 }} />
                    {formatDate(detailTarget.created_at)}
                  </strong>
                </div>
              )}
              {detailMailbox && (
                <div>
                  <span>Company Mailbox</span>
                  <strong>
                    {detailMailbox.email_address} ({detailMailbox.status}
                    {detailMailbox.storage
                      ? ` · ${formatMailBytes(detailMailbox.storage.used_bytes)} / ${formatMailBytes(detailMailbox.storage.quota_bytes)}`
                      : ''}
                    )
                  </strong>
                </div>
              )}
            </div>

            <div className="emp-detail-projects">
              <div className="emp-detail-subhead">
                <strong>Assigned Projects ({detailProjects.length})</strong>
              </div>
              {detailProjects.length > 0 ? (
                <div className="emp-project-list">
                  {detailProjects.map((proj) => (
                    <div key={proj.id} className="emp-project-item">
                      <strong>{proj.name}</strong>
                      <span>{proj.status}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted-empty">No projects assigned to this employee.</p>
              )}
            </div>

            <div className="modal-footer">
              <span />
              <div>
                <button type="button" className="button button-secondary" onClick={() => setDetailTarget(null)}>
                  Close
                </button>
                {onOpenCompanyMail && (
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={() => {
                      setDetailTarget(null)
                      onOpenCompanyMail()
                    }}
                  >
                    <Mail size={14} /> Open Company Mailbox
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Employee Modal */}
      {createOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="add-emp-title">
          <form className="form-modal" style={{ maxWidth: 540 }} onSubmit={handleCreateEmployee}>
            <div className="modal-heading">
              <div>
                <h2 id="add-emp-title">Add Employee</h2>
                <p>Provision a TEJASKP AI SOFTWARE employee account with Portal ID and automatic company mailbox.</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setCreateOpen(false)} disabled={busy}>
                <X size={18} />
              </button>
            </div>
            {createError && (
              <div className="cmail-alert-error" role="alert" style={{ marginBottom: 12 }}>
                <AlertCircle size={15} style={{ flex: 'none' }} />
                <span>{createError}</span>
              </div>
            )}
            <div className="form-grid">
              <label>
                Full name *
                <input
                  required
                  value={newEmployee.full_name}
                  onChange={(e) => {
                    const nextName = e.target.value
                    const suggested = nextName
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '.')
                      .replace(/^\.+|\.+$/g, '')
                      .slice(0, 32)
                    setNewEmployee((c) => ({
                      ...c,
                      full_name: nextName,
                      portal_id: c.portal_id ? c.portal_id : suggested,
                      email: c.email ? c.email : suggested,
                    }))
                  }}
                />
              </label>
              <label>
                Unique Portal ID *
                <input
                  required
                  value={newEmployee.portal_id}
                  onChange={(e) =>
                    setNewEmployee((c) => ({
                      ...c,
                      portal_id: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32),
                    }))
                  }
                  placeholder="e.g. john.smith"
                  aria-label="Unique Portal ID"
                />
              </label>
              <label>
                Personal email *
                <input
                  required
                  type="email"
                  value={newEmployee.personal_email}
                  onChange={(e) => setNewEmployee((c) => ({ ...c, personal_email: e.target.value }))}
                  placeholder="personal@example.com"
                />
              </label>
              <label>
                Company email *
                <div className="madmin-domain-input-row">
                  <input
                    required
                    type="text"
                    value={newEmployee.email}
                    onChange={(e) =>
                      setNewEmployee((c) => ({
                        ...c,
                        email: sanitizeCompanyEmailLocalPartInput(e.target.value, COMPANY_MAIL_DOMAIN),
                      }))
                    }
                    placeholder="username"
                    aria-label="Employee email username"
                  />
                  <span className="madmin-domain-suffix">@{COMPANY_MAIL_DOMAIN}</span>
                </div>
              </label>
              <label>
                Designation
                <input
                  value={newEmployee.job_title}
                  onChange={(e) => setNewEmployee((c) => ({ ...c, job_title: e.target.value }))}
                  placeholder="e.g. Project Coordinator"
                />
              </label>
              <label>
                Temporary password
                <PasswordInput
                  minLength={10}
                  value={newEmployee.password}
                  onChange={(e) => setNewEmployee((c) => ({ ...c, password: e.target.value }))}
                  placeholder="Min 10 chars (upper, lower, number)"
                  ariaLabel="Temporary password"
                />
              </label>
              <label>
                Role
                <input value="Employee (assigned server-side)" readOnly />
              </label>
              <label className="form-full" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  style={{ width: 16, height: 16 }}
                  checked={newEmployee.is_active}
                  onChange={(e) => {
                    const checked = e.target.checked
                    setNewEmployee((c) => ({
                      ...c,
                      is_active: checked,
                      provision_mailbox: checked ? c.provision_mailbox : false,
                    }))
                  }}
                />
                <span>Activate employee account immediately (otherwise remains Inactive until Admin activates it)</span>
              </label>
              <label className="form-full" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, opacity: newEmployee.is_active ? 1 : 0.65 }}>
                <input
                  type="checkbox"
                  style={{ width: 16, height: 16 }}
                  disabled={!newEmployee.is_active}
                  checked={newEmployee.is_active && newEmployee.provision_mailbox}
                  onChange={(e) => setNewEmployee((c) => ({ ...c, provision_mailbox: e.target.checked }))}
                />
                <span>Automatically provision @{COMPANY_MAIL_DOMAIN} mailbox (5 GB quota, requires active account)</span>
              </label>
            </div>
            <div className="demo-note inline-note">
              <ShieldCheck size={14} /> Leave temporary password blank to require onboarding via setup link (once email delivery is approved), or set one directly so the employee can sign in with their Portal ID and change it on first login.
            </div>
            <div className="modal-footer">
              <span />
              <div>
                <button type="button" className="button button-secondary" onClick={() => setCreateOpen(false)} disabled={busy}>
                  Cancel
                </button>
                <button type="submit" className="button button-primary" disabled={busy}>
                  <Plus size={15} /> {busy ? 'Creating...' : 'Create Employee'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Edit Employee Modal */}
      {editTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-emp-title">
          <form className="form-modal" style={{ maxWidth: 480 }} onSubmit={handleSaveEdit}>
            <div className="modal-heading">
              <div>
                <h2 id="edit-emp-title">Edit Employee</h2>
                <p>Update employee profile, Portal ID, personal email, and @{COMPANY_MAIL_DOMAIN} address.</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setEditTarget(null)} disabled={busy}>
                <X size={18} />
              </button>
            </div>
            {editError && (
              <div className="cmail-alert-error" role="alert" style={{ marginBottom: 12 }}>
                <AlertCircle size={15} style={{ flex: 'none' }} />
                <span>{editError}</span>
              </div>
            )}
            <div className="madmin-modal-fields">
              <label>
                FULL NAME
                <input
                  required
                  value={editForm.full_name}
                  onChange={(e) => setEditForm((f) => ({ ...f, full_name: e.target.value }))}
                />
              </label>
              <label>
                PORTAL ID
                <input
                  value={editForm.portal_id}
                  onChange={(e) =>
                    setEditForm((f) => ({
                      ...f,
                      portal_id: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32),
                    }))
                  }
                  placeholder="e.g. john.smith"
                />
              </label>
              <label>
                PERSONAL EMAIL
                <input
                  type="email"
                  value={editForm.personal_email}
                  onChange={(e) => setEditForm((f) => ({ ...f, personal_email: e.target.value }))}
                  placeholder="personal@example.com"
                />
              </label>
              <label>
                COMPANY EMAIL
                <div className="madmin-domain-input-row">
                  <input
                    required={isCompanyDomainEmail(editTarget.email)}
                    type="text"
                    value={editForm.email}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        email: sanitizeCompanyEmailLocalPartInput(e.target.value, COMPANY_MAIL_DOMAIN),
                      }))
                    }
                    placeholder="username"
                    aria-label="Edit employee email username"
                  />
                  <span className="madmin-domain-suffix">@{COMPANY_MAIL_DOMAIN}</span>
                </div>
              </label>
              <label>
                DESIGNATION
                <input
                  value={editForm.job_title}
                  onChange={(e) => setEditForm((f) => ({ ...f, job_title: e.target.value }))}
                  placeholder="e.g. Project Coordinator"
                />
              </label>
              <label>
                TEMPORARY / RESET PASSWORD (OPTIONAL)
                <PasswordInput
                  minLength={10}
                  value={editForm.password}
                  onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="Leave blank to keep existing password (min 10 chars)"
                  ariaLabel="Reset employee password"
                />
              </label>
              {!isCompanyDomainEmail(editTarget.email) && (
                <div className="demo-note inline-note" style={{ marginTop: 4 }}>
                  <ShieldCheck size={14} /> Replace personal email with an official @{COMPANY_MAIL_DOMAIN} address.
                </div>
              )}
            </div>
            <div className="modal-footer">
              <span />
              <div>
                <button type="button" className="button button-secondary" onClick={() => setEditTarget(null)} disabled={busy}>
                  Cancel
                </button>
                <button type="submit" className="button button-primary" disabled={busy}>
                  {busy ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Admin-Only Delete Employee Account Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-emp-title">
          <div className="form-modal mail-confirm-modal">
            <div className="modal-heading">
              <div>
                <h2 id="delete-emp-title">Delete employee account?</h2>
                <p>
                  This permanently deletes <strong>{deleteTarget.full_name}</strong> ({deleteTarget.email}) from workspace authentication and directory access.
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => { setDeleteTarget(null); setDeleteError('') }}
                disabled={busy}
              >
                <X size={18} />
              </button>
            </div>
            {deleteError && (
              <div className="cmail-alert-error" role="alert" style={{ marginBottom: 12 }}>
                <AlertCircle size={15} style={{ flex: 'none' }} />
                <span>{deleteError}</span>
              </div>
            )}
            <div className="modal-footer">
              <span />
              <div>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => { setDeleteTarget(null); setDeleteError('') }}
                  disabled={busy}
                >
                  Cancel
                </button>
                {deleteError && deleteTarget.is_active && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={handleDeactivateFromDelete}
                    disabled={busy}
                  >
                    <Power size={14} /> Deactivate Instead
                  </button>
                )}
                <button type="button" className="button button-danger" onClick={handleConfirmDelete} disabled={busy}>
                  <Trash2 size={14} /> {busy ? 'Deleting...' : 'Delete Account'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
