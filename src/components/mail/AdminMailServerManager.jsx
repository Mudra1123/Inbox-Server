import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle, Ban, CheckCircle2, HardDrive, Info, Mail, Plus,
  RefreshCw, Search, ShieldCheck, Sliders, Trash2, UserCheck, X,
} from 'lucide-react'
import { api } from '../../lib/api'
import { MailConfirmModal } from './MailConfirmModal'
import { COMPANY_MAIL_DOMAIN, formatMailBytes, GB_IN_BYTES, getInitials } from './mailUtils'

export function AdminMailServerManager({
  notify,
  onMailboxUpdated,
  currentUserId = null,
  autoOpenSelfProvisionNonce = 0,
}) {
  const [overview, setOverview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [errorStatus, setErrorStatus] = useState(null)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)

  // Provision modal state
  const [provisionOpen, setProvisionOpen] = useState(false)
  const [targetUserId, setTargetUserId] = useState('')
  const [localPart, setLocalPart] = useState('')
  const [accountType, setAccountType] = useState('employee')
  const [quotaGb, setQuotaGb] = useState('5')
  const [provisionError, setProvisionError] = useState('')
  const lastHandledSelfProvisionNonceRef = useRef(0)

  // Quota edit modal state
  const [quotaTarget, setQuotaTarget] = useState(null)
  const [nextQuotaGb, setNextQuotaGb] = useState('5')
  const [quotaError, setQuotaError] = useState('')

  // Status confirmation dialog state
  const [statusConfirm, setStatusConfirm] = useState(null)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError('')
    setErrorStatus(null)
    try {
      const res = await api.getAdminMailOverview()
      setOverview(res)
    } catch (err) {
      setErrorStatus(err?.status || null)
      setError(err.message || 'Unable to load mail server administration overview.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadOverview()
  }, [loadOverview])

  const domain = overview?.settings?.default_domain || COMPANY_MAIL_DOMAIN
  const eligibleUsers = overview?.eligible_users || []
  const mailboxes = overview?.mailboxes || []
  const summary = overview?.summary || {}
  const cleanupPending = Number(overview?.cleanup_queue_pending || 0)

  const selectedEligibleUser = eligibleUsers.find((u) => u.id === targetUserId) || null
  const isTargetAdmin = selectedEligibleUser?.role === 'admin'

  const openProvisionModal = useCallback((preferredUser = null) => {
    const initialUser = (preferredUser && preferredUser.id ? preferredUser : null) || eligibleUsers[0] || null
    setTargetUserId(initialUser?.id || '')
    if (initialUser?.full_name) {
      setLocalPart(initialUser.full_name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, ''))
    } else {
      setLocalPart('')
    }
    setAccountType(initialUser?.role === 'admin' ? 'admin' : 'employee')
    setQuotaGb('5')
    setProvisionError('')
    setProvisionOpen(true)
  }, [eligibleUsers])

  useEffect(() => {
    if (!autoOpenSelfProvisionNonce || autoOpenSelfProvisionNonce === lastHandledSelfProvisionNonceRef.current) {
      return
    }
    if (loading || !overview || !currentUserId) return
    lastHandledSelfProvisionNonceRef.current = autoOpenSelfProvisionNonce
    const selfEligible = eligibleUsers.find((u) => u.id === currentUserId) || null
    if (selfEligible) {
      openProvisionModal(selfEligible)
    }
  }, [autoOpenSelfProvisionNonce, loading, overview, currentUserId, eligibleUsers, openProvisionModal])

  const handleTargetUserChange = (userId) => {
    setTargetUserId(userId)
    const user = eligibleUsers.find((u) => u.id === userId)
    if (user?.full_name) {
      setLocalPart(user.full_name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, ''))
    }
    setAccountType(user?.role === 'admin' ? 'admin' : 'employee')
    setProvisionError('')
  }

  const handleConfirmProvision = async (e) => {
    e.preventDefault()
    setProvisionError('')
    const cleanLocal = localPart.trim().toLowerCase()
    if (!targetUserId) {
      setProvisionError('Select a target active workspace user.')
      return
    }
    if (!cleanLocal || cleanLocal.includes('@')) {
      setProvisionError(`Enter only the username before @${domain}.`)
      return
    }
    const parsedGb = Number(quotaGb)
    if (!Number.isFinite(parsedGb) || parsedGb <= 0) {
      setProvisionError('Quota must be greater than 0 GB.')
      return
    }

    setBusy(true)
    try {
      await api.provisionAdminMailbox({
        user_id: targetUserId,
        local_part: cleanLocal,
        account_type: isTargetAdmin ? 'admin' : accountType,
        quota_bytes: Math.round(parsedGb * GB_IN_BYTES),
      })
      notify(`Provisioned ${cleanLocal}@${domain}`)
      setProvisionOpen(false)
      await loadOverview()
      if (onMailboxUpdated) onMailboxUpdated()
    } catch (err) {
      setProvisionError(err.message || 'Failed to provision mailbox.')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmStatusChange = async () => {
    if (!statusConfirm) return
    setBusy(true)
    try {
      await api.updateAdminMailboxStatus(statusConfirm.mailbox.id, statusConfirm.nextStatus)
      notify(`Mailbox ${statusConfirm.mailbox.email_address} set to ${statusConfirm.nextStatus}`)
      setStatusConfirm(null)
      await loadOverview()
      if (onMailboxUpdated) onMailboxUpdated()
    } catch (err) {
      notify(err.message || 'Failed to update mailbox status.')
      setStatusConfirm(null)
    } finally {
      setBusy(false)
    }
  }

  const handleSaveQuota = async (e) => {
    e.preventDefault()
    if (!quotaTarget) return
    setQuotaError('')
    const gb = Number(nextQuotaGb)
    if (!Number.isFinite(gb) || gb <= 0) {
      setQuotaError('Enter a positive quota size in GB.')
      return
    }

    setBusy(true)
    try {
      await api.updateAdminMailboxQuota(quotaTarget.id, Math.round(gb * GB_IN_BYTES))
      notify(`Updated storage quota for ${quotaTarget.email_address}`)
      setQuotaTarget(null)
      await loadOverview()
      if (onMailboxUpdated) onMailboxUpdated()
    } catch (err) {
      setQuotaError(err.message || 'Failed to update mailbox quota.')
    } finally {
      setBusy(false)
    }
  }

  const handleRunCleanup = async () => {
    setBusy(true)
    try {
      const res = await api.runAdminMailCleanup({ limit: 100 })
      notify(`Cleanup complete: ${res.completed} removed, ${res.failed} failed`)
      await loadOverview()
    } catch (err) {
      notify(err.message || 'Cleanup failed.')
    } finally {
      setBusy(false)
    }
  }

  const filteredMailboxes = mailboxes.filter((mb) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      String(mb.display_name || '').toLowerCase().includes(q) ||
      String(mb.email_address || '').toLowerCase().includes(q) ||
      String(mb.account_type || '').toLowerCase().includes(q) ||
      String(mb.status || '').toLowerCase().includes(q)
    )
  })

  if (loading && !overview) {
    return (
      <div className="panel madmin-loading" aria-busy="true">
        <div className="skeleton-line skeleton-line-med" />
        <div className="skeleton-block" style={{ marginTop: 14 }} />
      </div>
    )
  }

  if (error) {
    const isPermissionError = errorStatus === 401 || errorStatus === 403
    return (
      <div className="panel cmail-list-state cmail-error-state" role="alert">
        <AlertCircle size={26} />
        <strong>{isPermissionError ? 'Administrator access unavailable' : 'Mail Server Manager unavailable'}</strong>
        <span>{error}</span>
        <button type="button" className="button button-secondary btn-xs" onClick={loadOverview}>
          <RefreshCw size={13} /> Retry
        </button>
      </div>
    )
  }

  return (
    <div className="madmin-wrap">
      <div className="madmin-top-bar">
        <div>
          <h2>Internal Mail Server Manager</h2>
          <p>Provision corporate @{domain} mailboxes, oversee quota limits, and manage mailbox status.</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="button button-secondary" onClick={loadOverview} disabled={busy || loading}>
            <RefreshCw size={15} className={loading ? 'spin-icon' : ''} /> Refresh
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={() => openProvisionModal()}
            disabled={busy || eligibleUsers.length === 0}
            title={eligibleUsers.length === 0 ? 'All active workspace users already have mailboxes' : 'Provision a new company mailbox'}
          >
            <Plus size={16} /> Provision Mailbox
          </button>
        </div>
      </div>

      <div className="madmin-kpi-grid">
        <div className="panel madmin-kpi-card">
          <div className="madmin-kpi-head">
            <span>ACTIVE MAILBOXES</span>
            <div className="madmin-kpi-icon madmin-icon-blue"><Mail size={16} /></div>
          </div>
          <strong>{summary.active_mailboxes ?? 0}</strong>
          <small>{summary.total_mailboxes ?? 0} total provisioned account(s)</small>
        </div>

        <div className="panel madmin-kpi-card">
          <div className="madmin-kpi-head">
            <span>STORAGE CAPACITY</span>
            <div className="madmin-kpi-icon madmin-icon-sky"><HardDrive size={16} /></div>
          </div>
          <strong>{formatMailBytes(summary.total_allocated_bytes ?? 0)}</strong>
          <small>
            {formatMailBytes(summary.total_used_bytes ?? 0)} used · {formatMailBytes(summary.total_available_bytes ?? 0)} free
          </small>
        </div>

        <div className="panel madmin-kpi-card">
          <div className="madmin-kpi-head">
            <span>DOMAIN &amp; ROUTING</span>
            <div className="madmin-kpi-icon madmin-icon-teal"><ShieldCheck size={16} /></div>
          </div>
          <strong className="madmin-status-good">Internal Active</strong>
          <small>@{domain} · External delivery locked off</small>
        </div>
      </div>

      <div className="panel madmin-directory-panel">
        <div className="madmin-filter-bar">
          <label className="madmin-search-input">
            <Search size={15} />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Filter by @${domain} email address, user name, or status...`}
            />
          </label>

          <div className="madmin-cleanup-pill">
            <span>Cleanup queue: <strong>{cleanupPending}</strong></span>
            <button
              type="button"
              className="button button-secondary btn-xs"
              onClick={handleRunCleanup}
              disabled={busy}
            >
              <Trash2 size={13} /> Run cleanup
            </button>
          </div>
        </div>

        <div className="madmin-mailbox-list">
          {filteredMailboxes.length === 0 ? (
            <div className="cmail-list-state">
              <Mail size={24} />
              <strong>{mailboxes.length === 0 ? 'No mailboxes provisioned yet' : 'No matching mailboxes'}</strong>
              <span>
                {mailboxes.length === 0
                  ? `Click "Provision Mailbox" to assign a user@` + `${domain} mailbox.`
                  : 'Adjust your search filter to inspect other mailboxes.'}
              </span>
            </div>
          ) : (
            filteredMailboxes.map((mb) => {
              const usedBytes = Number(mb.storage?.used_bytes || 0)
              const quotaBytes = Number(mb.quota_bytes || 0)
              const pct = Number(mb.storage?.percent_used ?? (quotaBytes > 0 ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0))

              return (
                <div key={mb.id} className="madmin-mailbox-row">
                  <div className="madmin-mb-identity">
                    <div className="avatar avatar-navy">{getInitials(mb.display_name, mb.email_address)}</div>
                    <div className="madmin-mb-meta">
                      <div className="madmin-mb-name-line">
                        <strong>{mb.display_name}</strong>
                        <span className="madmin-type-chip">{mb.account_type}</span>
                        <span className={`cmail-status-pill cmail-status-${mb.status}`}>{mb.status}</span>
                      </div>
                      <span className="madmin-mb-email">
                        <Mail size={12} /> {mb.email_address}
                      </span>
                    </div>
                  </div>

                  <div className="madmin-mb-usage">
                    <div className="cmail-progress-track">
                      <div
                        className={`cmail-progress-fill ${pct >= 90 ? 'cmail-progress-warn' : ''}`}
                        style={{ width: `${Math.min(100, Math.max(pct > 0 ? 4 : 0, pct))}%` }}
                      />
                    </div>
                    <small>
                      {formatMailBytes(usedBytes)} used of {formatMailBytes(quotaBytes)}
                    </small>
                  </div>

                  <div className="madmin-mb-actions">
                    <button
                      type="button"
                      className="button button-secondary btn-xs"
                      disabled={busy}
                      onClick={() => {
                        setQuotaTarget(mb)
                        setNextQuotaGb(String(Math.max(1, Math.round((quotaBytes / GB_IN_BYTES) * 10) / 10)))
                        setQuotaError('')
                      }}
                    >
                      <Sliders size={13} /> Quota
                    </button>

                    {mb.status === 'active' ? (
                      <button
                        type="button"
                        className="button button-secondary btn-xs"
                        disabled={busy}
                        onClick={() =>
                          setStatusConfirm({
                            mailbox: mb,
                            nextStatus: 'suspended',
                            title: `Suspend ${mb.email_address}?`,
                            message: 'Suspended mailboxes cannot send, draft, or read internal mail until reactivated.',
                            confirmLabel: 'Suspend mailbox',
                            danger: false,
                          })
                        }
                      >
                        <Ban size={13} /> Suspend
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button button-secondary btn-xs"
                        disabled={busy}
                        onClick={() =>
                          setStatusConfirm({
                            mailbox: mb,
                            nextStatus: 'active',
                            title: `Reactivate ${mb.email_address}?`,
                            message: 'Restores internal mail sending and reading access for this active user.',
                            confirmLabel: 'Reactivate mailbox',
                            danger: false,
                          })
                        }
                      >
                        <UserCheck size={13} /> Reactivate
                      </button>
                    )}

                    {mb.status !== 'revoked' && (
                      <button
                        type="button"
                        className="button button-secondary btn-xs text-danger"
                        disabled={busy}
                        onClick={() =>
                          setStatusConfirm({
                            mailbox: mb,
                            nextStatus: 'revoked',
                            title: `Revoke ${mb.email_address}?`,
                            message: 'Revoking disables all access for this mailbox address and blocks new deliveries.',
                            confirmLabel: 'Revoke mailbox',
                            danger: true,
                          })
                        }
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* Provision Mailbox Modal */}
      {provisionOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="provision-mb-title">
          <form className="form-modal madmin-provision-modal" onSubmit={handleConfirmProvision}>
            <div className="modal-heading">
              <div>
                <h2 id="provision-mb-title">Provision Internal Mailbox</h2>
                <p>Assign an official @{domain} company mailbox with 5 GB default storage.</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setProvisionOpen(false)} disabled={busy}>
                <X size={18} />
              </button>
            </div>

            <div className="madmin-modal-fields">
              <label>
                TARGET ACCOUNT
                <select value={targetUserId} onChange={(e) => handleTargetUserChange(e.target.value)} required>
                  <option value="">Select a user account...</option>
                  {eligibleUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.email})
                    </option>
                  ))}
                </select>
              </label>

              <div className="madmin-email-compose-group">
                <span>ASSIGNED EMAIL IDENTITY</span>
                <div className="madmin-domain-input-row">
                  <input
                    type="text"
                    required
                    value={localPart}
                    onChange={(e) => setLocalPart(e.target.value.replace(/\s+/g, ''))}
                    placeholder="username"
                    aria-label="Mailbox username"
                  />
                  <span className="madmin-domain-suffix">@{domain}</span>
                </div>
              </div>

              <div className="form-grid">
                <label>
                  ACCOUNT TYPE
                  <select
                    value={isTargetAdmin ? 'admin' : accountType}
                    onChange={(e) => setAccountType(e.target.value)}
                    disabled={isTargetAdmin}
                  >
                    {isTargetAdmin ? (
                      <option value="admin">Admin</option>
                    ) : (
                      <>
                        <option value="employee">Employee</option>
                        <option value="student">Student</option>
                      </>
                    )}
                  </select>
                </label>

                <label>
                  STORAGE QUOTA (GB)
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    required
                    value={quotaGb}
                    onChange={(e) => setQuotaGb(e.target.value)}
                  />
                </label>
              </div>

              <div className="madmin-info-callout">
                <Info size={16} />
                <span>
                  This mailbox allows the user to exchange internal company communications and receive
                  internal portal notifications on <strong>@{domain}</strong>.
                </span>
              </div>

              {provisionError && (
                <div className="cmail-alert-error" role="alert">
                  <AlertCircle size={15} />
                  <span>{provisionError}</span>
                </div>
              )}
            </div>

            <div className="modal-footer">
              <span />
              <div>
                <button type="button" className="button button-secondary" onClick={() => setProvisionOpen(false)} disabled={busy}>
                  Cancel
                </button>
                <button type="submit" className="button button-primary" disabled={busy}>
                  <CheckCircle2 size={15} /> {busy ? 'Provisioning...' : 'Confirm Provisioning'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Change Quota Modal */}
      {quotaTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="change-quota-title">
          <form className="form-modal" style={{ maxWidth: 460 }} onSubmit={handleSaveQuota}>
            <div className="modal-heading">
              <div>
                <h2 id="change-quota-title">Update Mailbox Quota</h2>
                <p>{quotaTarget.email_address}</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setQuotaTarget(null)} disabled={busy}>
                <X size={18} />
              </button>
            </div>

            <div className="madmin-modal-fields">
              <div className="madmin-quota-presets">
                {[1, 5, 10, 25].map((gb) => (
                  <button
                    key={gb}
                    type="button"
                    className={`button btn-xs ${Number(nextQuotaGb) === gb ? 'button-primary' : 'button-secondary'}`}
                    onClick={() => setNextQuotaGb(String(gb))}
                  >
                    {gb} GB
                  </button>
                ))}
              </div>
              <label>
                QUOTA LIMIT (GB)
                <input
                  type="number"
                  min="0.1"
                  step="0.5"
                  required
                  value={nextQuotaGb}
                  onChange={(e) => setNextQuotaGb(e.target.value)}
                />
              </label>
              {quotaError && (
                <div className="cmail-alert-error" role="alert">
                  <AlertCircle size={15} />
                  <span>{quotaError}</span>
                </div>
              )}
            </div>

            <div className="modal-footer">
              <span />
              <div>
                <button type="button" className="button button-secondary" onClick={() => setQuotaTarget(null)} disabled={busy}>
                  Cancel
                </button>
                <button type="submit" className="button button-primary" disabled={busy}>
                  {busy ? 'Saving...' : 'Save Quota'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <MailConfirmModal
        open={Boolean(statusConfirm)}
        title={statusConfirm?.title || ''}
        message={statusConfirm?.message || ''}
        confirmLabel={statusConfirm?.confirmLabel || 'Confirm'}
        danger={Boolean(statusConfirm?.danger)}
        busy={busy}
        onConfirm={handleConfirmStatusChange}
        onCancel={() => setStatusConfirm(null)}
      />
    </div>
  )
}
