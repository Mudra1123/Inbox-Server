import { useState } from 'react'
import {
  AlertTriangle, CheckCircle2, Clock3, HardDrive, Link2, Mail, RefreshCw, ShieldCheck, Unlink,
} from 'lucide-react'
import { api } from '../lib/api'

function formatBytes(bytes) {
  const b = Number(bytes || 0)
  if (b === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const idx = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)))
  return `${(b / (1024 ** idx)).toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`
}

const statusToneMap = {
  'Not Connected': 'status-waiting',
  'Authorization Pending': 'status-waiting',
  Connected: 'status-complete',
  Syncing: 'status-progress',
  Error: 'status-hold',
  Unavailable: 'status-hold',
}

const CALLBACK_REASON_MESSAGES = {
  oauth_denied: 'Google authorization was cancelled or denied.',
  oauth_missing_code: 'Google OAuth callback did not include an authorization code.',
  oauth_expired: 'The authorization session expired. Click Connect Company Gmail to try again.',
  oauth_state_invalid: 'OAuth security verification failed or was already used. Please restart the connection.',
  oauth_user_rejected: 'Your workspace account must remain active to complete Gmail authorization.',
  oauth_not_configured: 'Google OAuth credentials are not configured on the server yet.',
  oauth_exchange_failed: 'Could not complete token exchange with Google. Please try connecting again.',
}

export function getGmailCallbackNotice({ gmail, reason } = {}) {
  if (gmail === 'connected') {
    return { type: 'info', text: 'Company Gmail connected in read-only mode.' }
  }
  if (gmail === 'error') {
    return {
      type: 'error',
      text: CALLBACK_REASON_MESSAGES[reason] || 'Gmail authorization could not be completed. Please try again.',
    }
  }
  return null
}

export function getGmailStatusSummary(gmailStatus) {
  if (!gmailStatus || gmailStatus.status === 'Unavailable' || gmailStatus._fetchError) {
    return {
      rawStatus: 'Unavailable',
      badge: 'Unavailable',
      sidebarTitle: 'Gmail Status Unavailable',
      sidebarMessage: gmailStatus?._fetchError || 'Unable to verify Gmail connection status with API.',
      sidebarAction: 'Retry Gmail status',
      tone: statusToneMap.Unavailable,
      isConnected: false,
      isUnavailable: true,
    }
  }

  const rawStatus = gmailStatus.status || 'Not Connected'
  if (rawStatus === 'Connected') {
    return {
      rawStatus,
      badge: 'Connected',
      sidebarTitle: 'Gmail Connected',
      sidebarMessage: gmailStatus.gmail_account_email
        ? `Read-only sync active (${gmailStatus.gmail_account_email}).`
        : 'Read-only Gmail sync active.',
      sidebarAction: 'Manage Gmail sync',
      tone: statusToneMap.Connected,
      isConnected: true,
      isUnavailable: false,
    }
  }

  if (rawStatus === 'Syncing') {
    return {
      rawStatus,
      badge: 'Syncing',
      sidebarTitle: 'Gmail Syncing',
      sidebarMessage: 'Historical email import is currently running.',
      sidebarAction: 'View import progress',
      tone: statusToneMap.Syncing,
      isConnected: true,
      isUnavailable: false,
    }
  }

  if (rawStatus === 'Error') {
    return {
      rawStatus,
      badge: 'Error',
      sidebarTitle: 'Gmail Connection Error',
      sidebarMessage: gmailStatus.last_error || 'A Gmail sync error occurred. Open Settings to retry.',
      sidebarAction: 'Review error & retry',
      tone: statusToneMap.Error,
      isConnected: false,
      isUnavailable: false,
    }
  }

  if (gmailStatus.oauth_configured) {
    return {
      rawStatus: 'Not Connected',
      badge: 'Authorization Pending',
      sidebarTitle: 'Gmail Authorization Pending',
      sidebarMessage: 'Google OAuth is configured. Ready to authorize the company Gmail account.',
      sidebarAction: 'Connect Company Gmail',
      tone: statusToneMap['Authorization Pending'],
      isConnected: false,
      isUnavailable: false,
    }
  }

  return {
    rawStatus: 'Not Connected',
    badge: 'Not Connected',
    sidebarTitle: 'Gmail Not Connected',
    sidebarMessage: 'Google OAuth credentials are not configured on the server yet.',
    sidebarAction: 'Review Gmail setup',
    tone: statusToneMap['Not Connected'],
    isConnected: false,
    isUnavailable: false,
  }
}

export function GmailIntegrationPanel({ gmailStatus, callbackNotice, onRefresh, notify }) {
  const [dateFrom, setDateFrom] = useState(gmailStatus?.historical_range?.default_from || '2026-01-01')
  const [dateTo, setDateTo] = useState(gmailStatus?.historical_range?.default_to || '2026-06-30')
  const [busy, setBusy] = useState(false)
  const [setupMessage, setSetupMessage] = useState('')

  const summary = getGmailStatusSummary(gmailStatus)
  const status = summary.rawStatus
  const storage = gmailStatus?.storage || {
    quota_bytes: 5 * 1024 * 1024 * 1024,
    used_bytes: 0,
    available_bytes: 5 * 1024 * 1024 * 1024,
    percent_used: 0,
    email_archive_bytes: 0,
    attachment_bytes: 0,
    project_documents_excluded: true,
  }
  const syncHistory = gmailStatus?.sync_history || []

  const handleConnect = async () => {
    setBusy(true)
    setSetupMessage('')
    try {
      const res = await api.startGmailOAuth()
      if (res.auth_url) {
        window.location.assign(res.auth_url)
      }
    } catch (err) {
      setSetupMessage(err.message)
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleDisconnect = async () => {
    if (!window.confirm('Disconnect company Gmail? Already-imported emails and archives will be preserved.')) return
    setBusy(true)
    try {
      await api.disconnectGmail()
      notify('Gmail disconnected; historical archive preserved')
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleImport = async () => {
    setBusy(true)
    try {
      const res = await api.startHistoricalGmailImport({ date_from: dateFrom, date_to: dateTo })
      const imported = (res.sync_run?.messages_fetched ?? 0) - (res.sync_run?.duplicates_skipped ?? 0)
      const moreNote = res.sync_run?.has_more ? ' More pages remaining — click Continue to fetch the next batch.' : ''
      notify(`Batch complete: ${imported} new emails imported.${moreNote}`)
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
      if (onRefresh) await onRefresh()
    } finally {
      setBusy(false)
    }
  }

  const handleRetry = async (syncId) => {
    setBusy(true)
    try {
      const res = await api.retryGmailImport(syncId)
      const moreNote = res.sync_run?.has_more ? ' More pages remaining — click Continue for the next batch.' : ''
      notify(`Import batch finished.${moreNote}`)
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
      if (onRefresh) await onRefresh()
    } finally {
      setBusy(false)
    }
  }

  const handleResetLock = async () => {
    setBusy(true)
    try {
      const res = await api.resetGmailSyncLock()
      notify(res.reset ? 'Gmail sync status reset to Connected' : 'No stalled sync lock needed resetting')
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel gmail-admin-panel">
      <div className="panel-heading gmail-admin-header">
        <div>
          <div className="eyebrow">COMPANY GMAIL INTEGRATION · READ-ONLY ARCHIVE</div>
          <h2>Company Gmail Connection & 5 GB Email Archive</h2>
          <p>
            Read-only integration (<code>gmail.readonly</code>). Send, reply, forward, and delete actions remain disabled.
          </p>
        </div>
        <div className="gmail-admin-actions">
          <span className={`status-pill ${summary.tone}`}>
            <i />{summary.badge}
          </span>
          {summary.isUnavailable && onRefresh && (
            <button className="button button-secondary" disabled={busy} onClick={onRefresh}>
              <RefreshCw size={14} /> Refresh Status
            </button>
          )}
          {status === 'Connected' ? (
            <button className="button button-secondary" disabled={busy} onClick={handleDisconnect}>
              <Unlink size={14} /> Disconnect
            </button>
          ) : (
            <button className="button button-primary" disabled={busy || status === 'Syncing'} onClick={handleConnect}>
              <Link2 size={15} /> Connect Company Gmail
            </button>
          )}
        </div>
      </div>

      {callbackNotice && (
        <div
          className={callbackNotice.type === 'error' ? 'overdue-callout' : 'demo-note inline-note'}
          style={{ marginBottom: 10 }}
        >
          {callbackNotice.type === 'error' ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
          <span>{callbackNotice.text}</span>
        </div>
      )}

      {summary.isUnavailable && (
        <div className="overdue-callout">
          <AlertTriangle size={15} />
          <strong>Gmail status unavailable:</strong> {summary.sidebarMessage}
        </div>
      )}

      {status === 'Not Connected' && (
        <div className="gmail-pending-banner">
          <Clock3 size={16} />
          <div>
            <strong>
              {gmailStatus?.oauth_configured
                ? 'Google account authorization is pending.'
                : 'Google OAuth configuration is incomplete.'}
            </strong>
            <span>
              {gmailStatus?.oauth_configured
                ? ' OAuth credentials are ready on the server. Click Connect Company Gmail to authorize read-only access and import Jan 1 – Jun 30, 2026 emails.'
                : ' Configure GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI on the server before connecting Gmail.'}
            </span>
          </div>
        </div>
      )}

      {status === 'Syncing' && (
        <div className="gmail-pending-banner">
          <RefreshCw size={16} />
          <div style={{ flex: 1 }}>
            <strong>Gmail import in progress.</strong>
            <span> Fetching historical emails and attachments within the 5 GB storage quota.</span>
          </div>
          <button className="button button-secondary btn-xs" disabled={busy} onClick={handleResetLock}>
            Reset stalled lock
          </button>
        </div>
      )}

      {status === 'Error' && (
        <div className="overdue-callout" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>
            <AlertTriangle size={15} />{' '}
            <strong>Gmail sync error:</strong> {gmailStatus?.last_error || 'Previous sync encountered an error. You can retry the failed run below.'}
          </span>
          <button className="button button-secondary btn-xs" disabled={busy} onClick={handleResetLock}>
            Reset status
          </button>
        </div>
      )}

      {gmailStatus?.encryption?.warning && (
        <div className="demo-note inline-note" style={{ marginTop: 10 }}>
          <ShieldCheck size={14} /> {gmailStatus.encryption.warning}
        </div>
      )}

      {setupMessage && (
        <div className="demo-note inline-note" style={{ marginTop: 10 }}>
          <ShieldCheck size={14} /> {setupMessage}
        </div>
      )}

      <div className="gmail-admin-grid">
        <div className="gmail-subcard">
          <div className="gmail-subcard-head">
            <HardDrive size={16} />
            <div>
              <strong>Email Archive Storage Quota</strong>
              <span>Private Supabase Storage bucket (project documents excluded)</span>
            </div>
            <b>{storage.percent_used}%</b>
          </div>
          <div className="progress-track" style={{ height: 8, margin: '10px 0' }}>
            <span
              style={{
                width: `${Math.max(storage.percent_used, storage.used_bytes > 0 ? 2 : 0)}%`,
                background: storage.percent_used > 90 ? '#c0564b' : '#4d68c4',
              }}
            />
          </div>
          <div className="gmail-quota-meta">
            <span>Used: <strong>{formatBytes(storage.used_bytes)}</strong></span>
            <span>Available: <strong>{formatBytes(storage.available_bytes)}</strong></span>
            <span>Quota: <strong>{formatBytes(storage.quota_bytes)}</strong></span>
          </div>
          <div className="gmail-quota-breakdown">
            <small>Email body/archive: {formatBytes(storage.email_archive_bytes)}</small>
            <small>Attachments: {formatBytes(storage.attachment_bytes)}</small>
          </div>
        </div>

        <div className="gmail-subcard">
          <div className="gmail-subcard-head">
            <Mail size={16} />
            <div>
              <strong>Historical Email Import (Jan – Jun 2026)</strong>
              <span>
                {gmailStatus?.gmail_account_email
                  ? `Connected / target account: ${gmailStatus.gmail_account_email}`
                  : 'Authorized account email will appear after connection'}
              </span>
            </div>
          </div>
          <div className="gmail-import-controls">
            <label>
              From
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </label>
            <label>
              To
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </label>
            <button
              className="button button-secondary"
              disabled={busy || status !== 'Connected'}
              onClick={handleImport}
              title={status !== 'Connected' ? 'Connect Company Gmail before importing' : 'Import historical emails'}
            >
              <RefreshCw size={14} /> Import emails
            </button>
          </div>
          <small className="muted-empty" style={{ display: 'block', marginTop: 8 }}>
            Imports run in safe resumable batches, deduplicate by Gmail Message & Thread ID, and pause at the 5 GB quota. In Google External Testing mode, refresh tokens expire after 7 days until the app is published or moved to Internal Workspace.
          </small>
        </div>
      </div>

      {syncHistory.length > 0 && (
        <div className="table-scroll" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>STARTED</th>
                <th>RANGE</th>
                <th>STATUS</th>
                <th>FETCHED / SKIPPED</th>
                <th>MATCHED</th>
                <th>STORED</th>
                <th>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {syncHistory.slice(0, 5).map((run) => {
                const isFailed = run.status === 'failed'
                const hasMorePages = run.status === 'completed' && Boolean(run.next_page_token)
                const canResumeOrRetry = !busy && (status === 'Connected' || status === 'Error')
                return (
                  <tr key={run.id}>
                    <td>{new Date(run.started_at).toLocaleString('en-CA')}</td>
                    <td>{run.date_from || '—'} → {run.date_to || '—'}</td>
                    <td>
                      <span className={`status-pill ${run.status === 'completed' ? 'status-complete' : isFailed ? 'status-hold' : 'status-progress'}`}>
                        {run.status === 'completed' && <CheckCircle2 size={11} />}
                        {hasMorePages ? 'more pages' : run.status}
                      </span>
                    </td>
                    <td>{run.messages_fetched} ({run.duplicates_skipped || 0} dupes)</td>
                    <td>{run.clients_matched}</td>
                    <td>{formatBytes(run.bytes_stored)}</td>
                    <td>
                      {(isFailed || hasMorePages) ? (
                        <button
                          className="button button-secondary btn-xs"
                          disabled={!canResumeOrRetry}
                          onClick={() => handleRetry(run.id)}
                        >
                          {isFailed ? 'Retry' : 'Continue'}
                        </button>
                      ) : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
