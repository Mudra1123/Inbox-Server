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
  Connected: 'status-complete',
  Syncing: 'status-progress',
  Error: 'status-hold',
}

export function GmailIntegrationPanel({ gmailStatus, onRefresh, notify }) {
  const [dateFrom, setDateFrom] = useState(gmailStatus?.historical_range?.default_from || '2026-01-01')
  const [dateTo, setDateTo] = useState(gmailStatus?.historical_range?.default_to || '2026-06-30')
  const [busy, setBusy] = useState(false)
  const [setupMessage, setSetupMessage] = useState('')

  const status = gmailStatus?.status || 'Not Connected'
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
      notify(`Import complete: ${res.sync_run?.messages_fetched ?? 0} messages checked`)
      if (onRefresh) await onRefresh()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleRetry = async (syncId) => {
    setBusy(true)
    try {
      await api.retryGmailImport(syncId)
      notify('Historical import retry finished')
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
          <div className="eyebrow">PHASE 3 · ADMINISTRATOR GMAIL INTEGRATION</div>
          <h2>Company Gmail Connection & 5 GB Email Archive</h2>
          <p>
            Read-only integration (<code>gmail.readonly</code>). Send, reply, forward, and delete actions remain disabled.
          </p>
        </div>
        <div className="gmail-admin-actions">
          <span className={`status-pill ${statusToneMap[status] || 'status-waiting'}`}>
            <i />{status}
          </span>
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

      {status === 'Not Connected' && (
        <div className="gmail-pending-banner">
          <Clock3 size={16} />
          <div>
            <strong>Google account authorization is pending.</strong>
            <span>
              {' '}No company Gmail account is connected yet. Once your mentor/administrator adds Google OAuth credentials to <code>.env</code> and clicks <strong>Connect Company Gmail</strong>, historical emails (Jan 1 – Jun 30, 2026) can be imported safely.
            </span>
          </div>
        </div>
      )}

      {status === 'Error' && gmailStatus?.last_error && (
        <div className="overdue-callout">
          <AlertTriangle size={15} />
          <strong>Gmail sync error:</strong> {gmailStatus.last_error}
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
                  ? `Target account: ${gmailStatus.gmail_account_email}`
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
            Deduplicates by Gmail Message ID & Thread ID and pauses automatically if the 5 GB quota is reached.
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
              {syncHistory.slice(0, 5).map((run) => (
                <tr key={run.id}>
                  <td>{new Date(run.started_at).toLocaleString('en-CA')}</td>
                  <td>{run.date_from || '—'} → {run.date_to || '—'}</td>
                  <td>
                    <span className={`status-pill ${run.status === 'completed' ? 'status-complete' : run.status === 'failed' ? 'status-hold' : 'status-progress'}`}>
                      {run.status === 'completed' && <CheckCircle2 size={11} />}
                      {run.status}
                    </span>
                  </td>
                  <td>{run.messages_fetched} ({run.duplicates_skipped || 0} dupes)</td>
                  <td>{run.clients_matched}</td>
                  <td>{formatBytes(run.bytes_stored)}</td>
                  <td>
                    {run.status === 'failed' ? (
                      <button className="button button-secondary btn-xs" disabled={busy || status !== 'Connected'} onClick={() => handleRetry(run.id)}>
                        Retry
                      </button>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
