import { AlertTriangle, X } from 'lucide-react'

export function MailConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}) {
  if (!open) return null

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="mail-confirm-title">
      <div className="form-modal mail-confirm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-heading">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className={`mail-confirm-icon ${danger ? 'mail-confirm-danger' : ''}`}>
              <AlertTriangle size={18} />
            </div>
            <div>
              <h2 id="mail-confirm-title">{title}</h2>
              <p>{message}</p>
            </div>
          </div>
          <button type="button" className="icon-button" aria-label="Close confirmation" onClick={onCancel} disabled={busy}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-footer">
          <span />
          <div>
            <button type="button" className="button button-secondary" onClick={onCancel} disabled={busy}>
              {cancelLabel}
            </button>
            <button
              type="button"
              className={`button ${danger ? 'button-danger' : 'button-primary'}`}
              onClick={onConfirm}
              disabled={busy}
            >
              {busy ? 'Please wait...' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
