import { Archive, FileEdit, HardDrive, Inbox, PenSquare, Send, Star, Trash2 } from 'lucide-react'
import { formatMailBytes } from './mailUtils'

const MAIL_VIEW_FOLDERS = [
  { key: 'Inbox', label: 'Inbox', icon: Inbox },
  { key: 'Starred', label: 'Starred', icon: Star },
  { key: 'Sent', label: 'Sent', icon: Send },
  { key: 'Drafts', label: 'Drafts', icon: FileEdit },
  { key: 'Archive', label: 'Archive', icon: Archive },
  { key: 'Trash', label: 'Trash', icon: Trash2 },
]

export function MailSidebar({
  mailbox,
  storage,
  counts = {},
  activeView,
  onSelectView,
  onCompose,
}) {
  const isActiveMailbox = mailbox?.status === 'active'
  const usedBytes = Number(storage?.used_bytes || 0)
  const quotaBytes = Number(storage?.quota_bytes || mailbox?.quota_bytes || 0)
  const pct = Number(storage?.percent_used ?? (quotaBytes > 0 ? Math.min(100, (usedBytes / quotaBytes) * 100) : 0))

  return (
    <aside className="cmail-sidebar" aria-label="Mailbox folders">
      <button
        type="button"
        className="button button-primary cmail-compose-btn"
        onClick={onCompose}
        disabled={!isActiveMailbox}
      >
        <PenSquare size={16} />
        <span>Compose Email</span>
      </button>

      {mailbox && (
        <div className="cmail-identity-box">
          <div className="cmail-identity-top">
            <span className="cmail-identity-label">YOUR MAILBOX</span>
            <span className={`cmail-status-pill cmail-status-${mailbox.status}`}>
              {mailbox.status}
            </span>
          </div>
          <strong className="cmail-identity-address" title={mailbox.email_address}>
            {mailbox.email_address}
          </strong>
          <small>{mailbox.display_name}</small>
        </div>
      )}

      <nav className="cmail-folder-nav">
        {MAIL_VIEW_FOLDERS.map(({ key, label, icon: Icon }) => {
          let badge = null
          if (key === 'Inbox' && counts.InboxUnread > 0) badge = counts.InboxUnread
          if (key === 'Drafts' && counts.Drafts > 0) badge = counts.Drafts
          if (key === 'Trash' && counts.Trash > 0) badge = counts.Trash

          return (
            <button
              key={key}
              type="button"
              className={`folder-item ${activeView === key ? 'folder-active' : ''}`}
              onClick={() => onSelectView(key)}
            >
              <Icon size={16} />
              <span>{label}</span>
              {badge ? <b>{badge}</b> : null}
            </button>
          )
        })}
      </nav>

      {isActiveMailbox && storage && (
        <div className="cmail-storage-card">
          <div className="cmail-storage-head">
            <HardDrive size={14} />
            <span>Mailbox storage</span>
            <strong>{pct.toFixed(0)}%</strong>
          </div>
          <div className="cmail-progress-track" aria-label="Mailbox storage used">
            <div
              className={`cmail-progress-fill ${pct >= 90 ? 'cmail-progress-warn' : ''}`}
              style={{ width: `${Math.min(100, Math.max(pct > 0 ? 3 : 0, pct))}%` }}
            />
          </div>
          <small>
            {formatMailBytes(usedBytes)} of {formatMailBytes(quotaBytes)} used
          </small>
        </div>
      )}
    </aside>
  )
}
