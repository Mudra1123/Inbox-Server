import { AlertCircle, Inbox, MailOpen, Paperclip, RefreshCw, Star } from 'lucide-react'
import { formatMailDate, getInitials } from './mailUtils'

export function MailMessageList({
  items = [],
  selectedItemId,
  loading,
  error,
  activeView,
  search,
  onSelectItem,
  onToggleStar,
  onRetry,
}) {
  if (error) {
    return (
      <div className="cmail-list-state cmail-error-state" role="alert">
        <AlertCircle size={26} />
        <strong>Unable to load messages</strong>
        <span>{error}</span>
        {onRetry && (
          <button type="button" className="button button-secondary btn-xs" onClick={onRetry}>
            <RefreshCw size={13} /> Try again
          </button>
        )}
      </div>
    )
  }

  if (loading && items.length === 0) {
    return (
      <div className="cmail-skeleton-list" aria-busy="true" aria-label="Loading messages">
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="cmail-skeleton-row">
            <div className="skeleton-circle" />
            <div className="cmail-skeleton-lines">
              <div className="skeleton-line skeleton-line-short" />
              <div className="skeleton-line skeleton-line-med" />
              <div className="skeleton-line skeleton-line-long" />
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <div className="cmail-list-state">
        <div className="cmail-empty-icon">
          <Inbox size={26} />
        </div>
        <strong>
          {search
            ? 'No messages matched your search'
            : activeView === 'Inbox'
              ? 'Your inbox is clear'
              : `No messages in ${activeView}`}
        </strong>
        <span>
          {search
            ? 'Try a different keyword or clear the unread filter.'
            : activeView === 'Drafts'
              ? 'Saved drafts and incomplete replies will appear here.'
              : activeView === 'Trash'
                ? 'Deleted messages stay in Trash until permanently removed.'
                : 'Internal messages exchanged with your @tejaskpai.com team appear here.'}
        </span>
      </div>
    )
  }

  return (
    <div className="cmail-message-list" role="list">
      {items.map((item) => {
        const msg = item.message || {}
        const isSelected = selectedItemId === item.id
        const showRecipients = item.folder === 'Sent' || item.folder === 'Drafts' || item.recipient_role === 'sender' || item.recipient_role === 'draft'
        const partyLabel = showRecipients
          ? `To: ${(msg.to_emails || []).join(', ') || '(No recipients)'}`
          : msg.from_name || msg.from_email || 'Company Mail'
        const avatarSeed = showRecipients ? (msg.to_emails?.[0] || 'TO') : (msg.from_name || msg.from_email)
        const attCount = (msg.attachments || []).length

        return (
          <div
            key={item.id}
            role="listitem"
            className={`cmail-row ${item.is_unread ? 'cmail-row-unread' : ''} ${isSelected ? 'cmail-row-selected' : ''}`}
          >
            <button
              type="button"
              className="cmail-row-select"
              onClick={() => onSelectItem(item)}
            >
              <div className="avatar avatar-blue">{getInitials(avatarSeed)}</div>
              <div className="cmail-row-body">
                <div className="cmail-row-top">
                  <strong className="cmail-row-party">
                    {item.is_unread && <span className="cmail-unread-dot" aria-label="Unread" />}
                    {partyLabel}
                    {msg.is_draft && <span className="cmail-draft-pill">Draft</span>}
                  </strong>
                  <time>{formatMailDate(msg.sent_at || item.created_at)}</time>
                </div>
                <div className="cmail-row-subject">{msg.subject || '(No subject)'}</div>
                <div className="cmail-row-preview">
                  <span>{msg.snippet || '(No content preview)'}</span>
                  {attCount > 0 && (
                    <span className="cmail-att-badge" title={`${attCount} attachment(s)`}>
                      <Paperclip size={12} /> {attCount}
                    </span>
                  )}
                </div>
              </div>
            </button>

            <button
              type="button"
              className={`cmail-star-btn ${item.is_starred ? 'cmail-star-active' : ''}`}
              aria-label={item.is_starred ? 'Remove star' : 'Star message'}
              onClick={(e) => {
                e.stopPropagation()
                onToggleStar(item)
              }}
            >
              <Star size={15} fill={item.is_starred ? 'currentColor' : 'none'} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
