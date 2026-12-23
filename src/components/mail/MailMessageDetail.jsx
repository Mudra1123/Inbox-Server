import {
  Archive, ArchiveRestore, ArrowLeft, BadgeCheck, CheckCheck, Download, FileEdit,
  Forward, Mail, MailOpen, Paperclip, Reply, RotateCcw, ShieldCheck, Star, Trash2,
} from 'lucide-react'
import {
  buildSandboxedEmailDocument,
  formatMailBytes,
  formatMailDateTime,
  getInitials,
  splitBodyAndDigitalSignature,
} from './mailUtils'

function SafeMessageBody({ message }) {
  if (message?.body_html) {
    const srcDoc = buildSandboxedEmailDocument(message.body_html)
    return (
      <div className="cmail-html-frame-wrap">
        <iframe
          className="cmail-html-iframe"
          title={`Email content: ${message.subject || 'Message'}`}
          sandbox=""
          srcDoc={srcDoc}
        />
      </div>
    )
  }

  const { body, signature } = splitBodyAndDigitalSignature(message?.body_text, message?.from_email)
  return (
    <>
      <pre className="cmail-text-body">
        {body || (signature ? '' : '(Empty message body)')}
      </pre>
      {signature && (
        <div className="cmail-signature-card" aria-label="Verified digital signature">
          <div className="cmail-signature-card-head">
            <BadgeCheck size={13} />
            <span>Digital Signature</span>
          </div>
          <strong>{signature.name}</strong>
          <span>{signature.designation} &middot; {signature.company}</span>
          <small>{signature.email}</small>
        </div>
      )}
    </>
  )
}

export function MailMessageDetail({
  detail,
  loading,
  error,
  busy,
  onBack,
  onReply,
  onForward,
  onEditDraft,
  onToggleStar,
  onToggleUnread,
  onToggleArchive,
  onMoveToTrash,
  onRestore,
  onPermanentDelete,
  onDownloadAttachment,
}) {
  if (loading && !detail) {
    return (
      <div className="cmail-detail-pane" aria-busy="true">
        <div className="cmail-detail-skeleton">
          <div className="skeleton-line skeleton-line-med" />
          <div className="skeleton-line skeleton-line-short" />
          <div className="skeleton-block" />
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="cmail-detail-pane cmail-detail-empty">
        <Mail size={28} />
        <strong>Unable to load conversation</strong>
        <span>{error}</span>
      </div>
    )
  }

  if (!detail?.item) {
    return (
      <div className="cmail-detail-pane cmail-detail-empty">
        <div className="cmail-empty-icon">
          <Mail size={26} />
        </div>
        <strong>Select a message to read</strong>
        <span>Choose any message from your @tejaskpai.com mailbox to read, reply, forward, or manage attachments.</span>
      </div>
    )
  }

  const { item, thread = [], deliveries = [] } = detail
  const msg = item.message || {}
  const isTrash = item.folder === 'Trash'
  const isDraft = Boolean(msg.is_draft) || item.recipient_role === 'draft'
  const threadList = thread.length > 0 ? thread : [item]

  return (
    <div className="cmail-detail-pane">
      <div className="cmail-detail-actions">
        <button type="button" className="button button-secondary btn-xs cmail-mobile-back" onClick={onBack}>
          <ArrowLeft size={14} /> Back
        </button>

        <div className="cmail-action-group">
          {isDraft ? (
            <button
              type="button"
              className="button button-primary btn-xs"
              disabled={busy}
              onClick={() => onEditDraft(detail)}
            >
              <FileEdit size={14} /> Resume Draft
            </button>
          ) : (
            <>
              <button
                type="button"
                className="button button-primary btn-xs"
                disabled={busy || isTrash}
                onClick={() => onReply(msg)}
              >
                <Reply size={14} /> Reply
              </button>
              <button
                type="button"
                className="button button-secondary btn-xs"
                disabled={busy || isTrash}
                onClick={() => onForward(msg)}
              >
                <Forward size={14} /> Forward
              </button>
            </>
          )}

          <button
            type="button"
            className="button button-secondary btn-xs"
            disabled={busy}
            onClick={() => onToggleStar(item)}
            title={item.is_starred ? 'Unstar' : 'Star'}
          >
            <Star size={14} fill={item.is_starred ? 'currentColor' : 'none'} />
          </button>

          {!isDraft && (
            <button
              type="button"
              className="button button-secondary btn-xs"
              disabled={busy}
              onClick={() => onToggleUnread(item)}
            >
              <MailOpen size={14} /> {item.is_unread ? 'Mark read' : 'Mark unread'}
            </button>
          )}

          {!isTrash && !isDraft && (
            <button
              type="button"
              className="button button-secondary btn-xs"
              disabled={busy}
              onClick={() => onToggleArchive(item)}
            >
              {item.is_archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
              {item.is_archived ? 'Unarchive' : 'Archive'}
            </button>
          )}

          {isTrash ? (
            <>
              <button
                type="button"
                className="button button-secondary btn-xs"
                disabled={busy}
                onClick={() => onRestore(item)}
              >
                <RotateCcw size={14} /> Restore
              </button>
              <button
                type="button"
                className="button button-secondary btn-xs text-danger"
                disabled={busy}
                onClick={() => onPermanentDelete(item)}
              >
                <Trash2 size={14} /> Delete permanently
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button button-secondary btn-xs text-danger"
              disabled={busy}
              onClick={() => (isDraft ? onPermanentDelete(item) : onMoveToTrash(item))}
            >
              <Trash2 size={14} /> {isDraft ? 'Discard draft' : 'Move to Trash'}
            </button>
          )}
        </div>
      </div>

      <div className="cmail-detail-scroll">
        <div className="cmail-subject-header">
          <div>
            <h2>{msg.subject || '(No subject)'}</h2>
            <div className="cmail-subject-meta">
              <span className="cmail-folder-chip">{item.folder}</span>
              {item.is_archived && <span className="cmail-folder-chip cmail-chip-teal">Archived</span>}
              {item.recipient_role === 'bcc' && (
                <span className="cmail-folder-chip" title="Delivered privately via BCC">
                  BCC recipient
                </span>
              )}
              <span>{threadList.length} message{threadList.length === 1 ? '' : 's'} in thread</span>
            </div>
          </div>
          <div className="cmail-security-tag">
            <ShieldCheck size={14} />
            <span>Internal encrypted mail</span>
          </div>
        </div>

        <div className="cmail-thread-stack">
          {threadList.map((entry) => {
            const m = entry.message || {}
            const atts = m.attachments || []
            const hasBcc = Array.isArray(m.bcc_emails) && m.bcc_emails.length > 0

            return (
              <article key={entry.id} className="cmail-message-card">
                <header className="cmail-message-head">
                  <div className="cmail-sender-block">
                    <div className="avatar avatar-blue">{getInitials(m.from_name, m.from_email)}</div>
                    <div>
                      <div className="cmail-sender-line">
                        <strong>{m.from_name || m.from_email}</strong>
                        <span>&lt;{m.from_email}&gt;</span>
                        {m.is_draft && <span className="cmail-draft-pill">Draft</span>}
                      </div>
                      <div className="cmail-recipients-meta">
                        <div>
                          <span>To:</span> {(m.to_emails || []).join(', ') || '—'}
                        </div>
                        {(m.cc_emails || []).length > 0 && (
                          <div>
                            <span>CC:</span> {m.cc_emails.join(', ')}
                          </div>
                        )}
                        {hasBcc && (
                          <div>
                            <span>BCC (visible only to you):</span> {m.bcc_emails.join(', ')}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <time className="cmail-message-time">
                    {formatMailDateTime(m.sent_at || m.created_at)}
                  </time>
                </header>

                <div className="cmail-message-content">
                  <SafeMessageBody message={m} />
                </div>

                {atts.length > 0 && (
                  <div className="cmail-attachments-box">
                    <div className="cmail-attachments-label">
                      <Paperclip size={13} /> Attachments ({atts.length})
                    </div>
                    <div className="cmail-attachments-grid">
                      {atts.map((att) => (
                        <div key={att.id} className="cmail-att-card">
                          <div className="cmail-att-info">
                            <strong title={att.file_name}>{att.file_name}</strong>
                            <small>{formatMailBytes(att.size_bytes)}</small>
                          </div>
                          <button
                            type="button"
                            className="button button-secondary btn-xs"
                            onClick={() => onDownloadAttachment(att)}
                          >
                            <Download size={13} /> Download
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>

        {deliveries.length > 0 && (
          <div className="cmail-deliveries-box">
            <div className="cmail-deliveries-title">
              <CheckCheck size={14} /> Internal Delivery Status
            </div>
            <div className="cmail-deliveries-list">
              {deliveries.map((del) => (
                <div key={del.id} className="cmail-delivery-row">
                  <span>{del.recipient_email}</span>
                  <span className="cmail-status-pill cmail-status-active">{del.status}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
