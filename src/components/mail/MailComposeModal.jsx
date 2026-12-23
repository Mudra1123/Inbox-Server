import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle, BadgeCheck, Lock, Mail, Paperclip, Save, Send, Server, ShieldAlert, Trash2, UploadCloud, X,
} from 'lucide-react'
import { api } from '../../lib/api'
import { MailConfirmModal } from './MailConfirmModal'
import {
  appendDigitalSignatureToBody,
  buildComposerDigitalSignature,
  COMPANY_MAIL_DOMAIN,
  formatMailBytes,
  MAX_MAIL_ATTACHMENT_BYTES,
  MAX_PROXIED_ATTACHMENT_BYTES,
  stripTrailingDigitalSignature,
  validateInternalRecipientEmail,
} from './mailUtils'

function RecipientInputRow({
  label,
  values,
  onChange,
  directory,
  placeholder,
  disabled,
}) {
  const [inputValue, setInputValue] = useState('')
  const [error, setError] = useState('')
  const [openSuggest, setOpenSuggest] = useState(false)

  const normalizedQuery = inputValue.trim().toLowerCase()
  const suggestions = (directory || [])
    .filter(
      (entry) =>
        !values.includes(entry.email_address) &&
        (!normalizedQuery ||
          entry.email_address.toLowerCase().includes(normalizedQuery) ||
          entry.display_name.toLowerCase().includes(normalizedQuery))
    )
    .slice(0, 50)

  const addAddress = (raw) => {
    const check = validateInternalRecipientEmail(raw, COMPANY_MAIL_DOMAIN)
    if (!check.valid) {
      setError(check.error)
      return false
    }
    if (!values.includes(check.email)) {
      onChange([...values, check.email])
    }
    setInputValue('')
    setError('')
    setOpenSuggest(false)
    return true
  }

  const handleKeyDown = (e) => {
    if (['Enter', ',', ';', 'Tab'].includes(e.key) && inputValue.trim()) {
      e.preventDefault()
      addAddress(inputValue)
    } else if (e.key === 'Backspace' && !inputValue && values.length > 0) {
      onChange(values.slice(0, -1))
    }
  }

  return (
    <div className="cmail-field-block">
      <div className="cmail-recipient-row">
        <span className="cmail-field-label">{label}</span>
        <div className="cmail-chip-input-wrap">
          <div className="cmail-chip-list">
            {values.map((addr) => (
              <span key={addr} className="cmail-chip">
                {addr}
                <button
                  type="button"
                  aria-label={`Remove ${addr}`}
                  disabled={disabled}
                  onClick={() => onChange(values.filter((v) => v !== addr))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
            <input
              type="text"
              value={inputValue}
              disabled={disabled}
              placeholder={values.length === 0 ? placeholder : ''}
              onFocus={() => setOpenSuggest(true)}
              onBlur={() => {
                window.setTimeout(() => setOpenSuggest(false), 160)
                if (inputValue.trim()) addAddress(inputValue)
              }}
              onChange={(e) => {
                setInputValue(e.target.value)
                setError('')
                setOpenSuggest(true)
              }}
              onKeyDown={handleKeyDown}
            />
          </div>

          {openSuggest && suggestions.length > 0 && (
            <div className="cmail-autocomplete-menu" role="listbox">
              {suggestions.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="option"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    addAddress(entry.email_address)
                  }}
                >
                  <strong>{entry.display_name}</strong>
                  <span>{entry.email_address}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {error && <div className="cmail-inline-error">{error}</div>}
    </div>
  )
}

export function MailComposeModal({
  open,
  mailbox,
  currentUser = null,
  signature = null,
  isAdmin = false,
  mailboxLoading = false,
  mailboxError = '',
  onOpenMailManager = null,
  initialMode = 'new', // 'new' | 'draft' | 'reply' | 'forward'
  initialDraft = null,
  referenceMessage = null,
  onClose,
  onSent,
  onDraftChanged,
  notify,
}) {
  const [draftId, setDraftId] = useState(null)
  const [parentMessageId, setParentMessageId] = useState(null)
  const [toEmails, setToEmails] = useState([])
  const [ccEmails, setCcEmails] = useState([])
  const [bccEmails, setBccEmails] = useState([])
  const [showCc, setShowCc] = useState(false)
  const [showBcc, setShowBcc] = useState(false)
  const [subject, setSubject] = useState('')
  const [bodyText, setBodyText] = useState('')
  const [attachments, setAttachments] = useState([])
  const [directory, setDirectory] = useState([])
  const [errorMsg, setErrorMsg] = useState('')
  const [uploadingName, setUploadingName] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false)
  const fileInputRef = useRef(null)
  const idempotencyKeyRef = useRef(null)

  const isMailboxActive = mailbox?.status === 'active' && Boolean(mailbox?.email_address)
  const fieldsDisabled = busy || !isMailboxActive
  const composerSignature = isMailboxActive
    ? buildComposerDigitalSignature({ user: currentUser, mailbox, signature })
    : null

  useEffect(() => {
    if (!open) return
    idempotencyKeyRef.current = null
    setErrorMsg('')

    if (isMailboxActive) {
      api
        .getMailDirectory()
        .then((res) => setDirectory(res.mailboxes || []))
        .catch(() => setDirectory([]))
    } else {
      setDirectory([])
    }

    if (initialMode === 'draft' && initialDraft) {
      const m = initialDraft.message || initialDraft
      setDraftId(m.id)
      setParentMessageId(m.parent_message_id || null)
      setToEmails(m.to_emails || [])
      setCcEmails(m.cc_emails || [])
      setBccEmails(m.bcc_emails || [])
      setShowCc((m.cc_emails || []).length > 0)
      setShowBcc((m.bcc_emails || []).length > 0)
      setSubject(m.subject === '(No subject)' ? '' : (m.subject || ''))
      setBodyText(stripTrailingDigitalSignature(m.body_text || '', mailbox?.email_address))
      setAttachments(m.attachments || [])
    } else if (initialMode === 'reply' && referenceMessage) {
      const orig = referenceMessage
      const replyTarget = orig.from_email && orig.from_email !== mailbox?.email_address
        ? [orig.from_email]
        : (orig.to_emails || []).filter((e) => e !== mailbox?.email_address)
      setDraftId(null)
      setParentMessageId(orig.id)
      setToEmails(replyTarget)
      setCcEmails([])
      setBccEmails([])
      setShowCc(false)
      setShowBcc(false)
      const sub = orig.subject || ''
      setSubject(/^re:/i.test(sub) ? sub : `Re: ${sub}`)
      setBodyText(`\n\n--- On ${orig.sent_at || orig.created_at || ''}, ${orig.from_email} wrote ---\n${orig.body_text || ''}`)
      setAttachments([])
    } else if (initialMode === 'forward' && referenceMessage) {
      const orig = referenceMessage
      setDraftId(null)
      setParentMessageId(orig.id)
      setToEmails([])
      setCcEmails([])
      setBccEmails([])
      setShowCc(false)
      setShowBcc(false)
      const sub = orig.subject || ''
      setSubject(/^fwd:/i.test(sub) ? sub : `Fwd: ${sub}`)
      setBodyText(
        `\n\n--- Forwarded message ---\nFrom: ${orig.from_email}\nSubject: ${sub}\n\n${orig.body_text || ''}`
      )
      setAttachments([])
    } else {
      setDraftId(null)
      setParentMessageId(null)
      setToEmails([])
      setCcEmails([])
      setBccEmails([])
      setShowCc(false)
      setShowBcc(false)
      setSubject('')
      setBodyText('')
      setAttachments([])
    }
  }, [open, initialMode, initialDraft, referenceMessage, mailbox?.email_address, isMailboxActive])

  if (!open) return null

  const ensureDraftId = async () => {
    if (!isMailboxActive) {
      throw new Error(`An active @${COMPANY_MAIL_DOMAIN} company mailbox must be provisioned first.`)
    }
    const payload = {
      to_emails: toEmails,
      cc_emails: ccEmails,
      bcc_emails: bccEmails,
      subject: subject.trim() || '(No subject)',
      body_text: bodyText,
      parent_message_id: parentMessageId || undefined,
    }
    if (draftId) {
      await api.updateMailDraft(draftId, payload)
      return draftId
    }
    const created = await api.createMailDraft(payload)
    const nextId = created?.draft?.id
    if (!nextId) throw new Error('Unable to initialize draft record.')
    setDraftId(nextId)
    if (onDraftChanged) onDraftChanged()
    return nextId
  }

  const handleSaveDraft = async () => {
    setErrorMsg('')
    setBusy(true)
    try {
      await ensureDraftId()
      notify('Draft saved')
      if (onDraftChanged) onDraftChanged()
      onClose()
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save draft.')
    } finally {
      setBusy(false)
    }
  }

  const handleAttachFiles = async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    if (!files.length) return

    setErrorMsg('')
    setBusy(true)
    try {
      const targetDraftId = await ensureDraftId()
      for (const file of files) {
        if (file.size <= 0) {
          throw new Error(`"${file.name}" is empty and cannot be attached.`)
        }
        if (file.size > MAX_MAIL_ATTACHMENT_BYTES) {
          throw new Error(`"${file.name}" exceeds the 25 MB per-attachment limit.`)
        }

        setUploadingName(file.name)
        let res
        if (file.size <= MAX_PROXIED_ATTACHMENT_BYTES) {
          res = await api.uploadSmallMailAttachment(targetDraftId, file)
        } else {
          const prepared = await api.prepareMailAttachmentUpload(targetDraftId, {
            original_name: file.name,
            mime_type: file.type || 'application/octet-stream',
            expected_size_bytes: file.size,
          })
          await api.uploadLargeMailAttachmentDirect({
            ...prepared,
            file,
          })
          res = await api.finalizeMailAttachmentUpload(targetDraftId, {
            reservation_id: prepared.reservation_id,
            storage_path: prepared.storage_path,
            original_name: file.name,
            mime_type: file.type || 'application/octet-stream',
          })
        }
        if (res?.attachment) {
          setAttachments((prev) => [...prev, res.attachment])
        }
      }
      if (onDraftChanged) onDraftChanged()
    } catch (err) {
      setErrorMsg(err.message || 'Attachment upload failed.')
    } finally {
      setUploadingName('')
      setBusy(false)
    }
  }

  const handleRemoveAttachment = async (attachmentId) => {
    if (!draftId) return
    setErrorMsg('')
    setBusy(true)
    try {
      await api.deleteMailAttachment(draftId, attachmentId)
      setAttachments((prev) => prev.filter((a) => a.id !== attachmentId))
      if (onDraftChanged) onDraftChanged()
    } catch (err) {
      setErrorMsg(err.message || 'Unable to remove attachment.')
    } finally {
      setBusy(false)
    }
  }

  const handleSend = async (e) => {
    e.preventDefault()
    setErrorMsg('')

    if (!isMailboxActive) {
      setErrorMsg(`An active @${COMPANY_MAIL_DOMAIN} company mailbox must be provisioned before sending emails.`)
      return
    }

    const trimmedSubject = subject.trim()
    if (!trimmedSubject) {
      setErrorMsg('Please enter an email subject before sending.')
      return
    }

    const allRecipients = [...toEmails, ...ccEmails, ...bccEmails]
    if (allRecipients.length === 0) {
      setErrorMsg('Please add at least one internal @tejaskpai.com recipient in To, CC, or BCC.')
      return
    }
    for (const addr of allRecipients) {
      const check = validateInternalRecipientEmail(addr, COMPANY_MAIL_DOMAIN)
      if (!check.valid) {
        setErrorMsg(check.error)
        return
      }
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    }

    setBusy(true)
    try {
      const signedBodyText = appendDigitalSignatureToBody(bodyText, composerSignature)
      await api.sendInternalMail(
        {
          draft_message_id: draftId || undefined,
          parent_message_id: draftId ? undefined : parentMessageId || undefined,
          to_emails: toEmails,
          cc_emails: ccEmails,
          bcc_emails: bccEmails,
          subject: trimmedSubject,
          body_text: signedBodyText,
          include_signature: true,
        },
        { idempotencyKey: idempotencyKeyRef.current }
      )
      notify('Internal message sent')
      if (onSent) onSent()
      onClose()
    } catch (err) {
      // Allow clean retry with a fresh key unless it was duplicate prevention
      if (err?.status !== 409) {
        idempotencyKeyRef.current = null
      }
      setErrorMsg(err.message || 'Failed to send email.')
    } finally {
      setBusy(false)
    }
  }

  const hasUnsavedContent =
    Boolean(draftId) ||
    toEmails.length > 0 ||
    ccEmails.length > 0 ||
    bccEmails.length > 0 ||
    Boolean(subject.trim()) ||
    Boolean(bodyText.trim()) ||
    attachments.length > 0

  const requestDiscard = () => {
    if (!hasUnsavedContent) {
      onClose()
      return
    }
    setConfirmDiscardOpen(true)
  }

  const confirmDiscard = async () => {
    setBusy(true)
    try {
      if (draftId) {
        await api.deleteMailDraft(draftId)
        notify('Draft discarded')
        if (onDraftChanged) onDraftChanged('discarded')
      }
      setConfirmDiscardOpen(false)
      onClose()
    } catch (err) {
      setErrorMsg(err.message || 'Failed to discard draft.')
      setConfirmDiscardOpen(false)
    } finally {
      setBusy(false)
    }
  }

  const unprovisionedTitle = mailboxLoading
    ? 'Checking Mailbox Status'
    : mailboxError
      ? 'Mailbox Status Unavailable'
      : mailbox
        ? `Company Mailbox ${mailbox.status === 'revoked' ? 'Revoked' : 'Suspended'}`
        : 'Company Mailbox Required'

  const unprovisionedHeading = mailboxLoading
    ? `Verifying your @${COMPANY_MAIL_DOMAIN} mailbox...`
    : mailboxError
      ? 'Unable to verify your company mailbox'
      : mailbox
        ? `Mailbox ${mailbox.email_address} is ${mailbox.status}`
        : `Active @${COMPANY_MAIL_DOMAIN} Mailbox Required`

  const unprovisionedDescription = mailboxLoading
    ? `Please wait while we verify whether an active @${COMPANY_MAIL_DOMAIN} mailbox is provisioned for your account.`
    : mailboxError
      ? mailboxError
      : mailbox
        ? `Your company mailbox (${mailbox.email_address}) is currently ${mailbox.status}. An active @${COMPANY_MAIL_DOMAIN} company mailbox is required to compose or send internal emails.`
        : `An active @${COMPANY_MAIL_DOMAIN} company mailbox must be provisioned for your account before you can compose or send internal emails.`

  return (
    <>
      <div className="modal-backdrop cmail-compose-backdrop" role="dialog" aria-modal="true" aria-labelledby="cmail-compose-title">
        {!isMailboxActive ? (
          <div className="form-modal cmail-compose-modal cmail-compose-modal-compact">
            <div className="modal-heading cmail-compose-header">
              <div>
                <h2 id="cmail-compose-title">{unprovisionedTitle}</h2>
                <p>Internal corporate email on @{COMPANY_MAIL_DOMAIN}.</p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close compose"
                onClick={onClose}
              >
                <X size={18} />
              </button>
            </div>

            <div className="cmail-compose-setup" role={mailboxError ? 'alert' : 'status'}>
              <div className={`cmail-compose-setup-icon ${mailboxError || mailbox ? 'is-warning' : ''}`}>
                {mailboxError || mailbox ? <ShieldAlert size={24} /> : <Mail size={24} />}
              </div>
              <h3>{unprovisionedHeading}</h3>
              <p>{unprovisionedDescription}</p>
              <div className="cmail-compose-setup-hint">
                <Lock size={13} />
                <span>
                  {isAdmin
                    ? `Provision or activate your own @${COMPANY_MAIL_DOMAIN} mailbox in Mail Server Manager to enable composing.`
                    : `Contact an administrator to provision or activate your @${COMPANY_MAIL_DOMAIN} company mailbox.`}
                </span>
              </div>
            </div>

            <div className="modal-footer cmail-compose-footer cmail-compose-setup-footer">
              <button
                type="button"
                className="button button-secondary"
                onClick={onClose}
              >
                Close
              </button>
              {isAdmin && onOpenMailManager && (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={onOpenMailManager}
                >
                  <Server size={15} /> Open Mail Server Manager
                </button>
              )}
            </div>
          </div>
        ) : (
          <form className="form-modal cmail-compose-modal" onSubmit={handleSend}>
            <div className="modal-heading cmail-compose-header">
              <div>
                <h2 id="cmail-compose-title">
                  {initialMode === 'reply'
                    ? 'Reply to internal message'
                    : initialMode === 'forward'
                      ? 'Forward internal message'
                      : draftId
                        ? 'Edit draft'
                        : 'Compose internal email'}
                </h2>
                <p>Internal corporate mail restricted to provisioned @{COMPANY_MAIL_DOMAIN} mailboxes.</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close compose" onClick={requestDiscard} disabled={busy}>
                <X size={18} />
              </button>
            </div>

            <div className="cmail-compose-main">
              <div className="cmail-compose-envelope">
                <div className="cmail-from-row">
                  <span className="cmail-field-label">From</span>
                  <div className="cmail-from-value">
                    <Lock size={13} />
                    <strong>{mailbox.display_name}</strong>
                    <span className="cmail-from-addr">&lt;{mailbox.email_address}&gt;</span>
                  </div>
                  <div className="cmail-ccbcc-toggles">
                    {!showCc && (
                      <button type="button" disabled={fieldsDisabled} onClick={() => setShowCc(true)}>CC</button>
                    )}
                    {!showBcc && (
                      <button type="button" disabled={fieldsDisabled} onClick={() => setShowBcc(true)}>BCC</button>
                    )}
                  </div>
                </div>

                <RecipientInputRow
                  label="To"
                  values={toEmails}
                  onChange={setToEmails}
                  directory={directory}
                  disabled={fieldsDisabled}
                  placeholder={`Search or type colleague@${COMPANY_MAIL_DOMAIN}...`}
                />

                {showCc && (
                  <RecipientInputRow
                    label="CC"
                    values={ccEmails}
                    onChange={setCcEmails}
                    directory={directory}
                    disabled={fieldsDisabled}
                    placeholder={`Add CC recipient (@${COMPANY_MAIL_DOMAIN})...`}
                  />
                )}

                {showBcc && (
                  <RecipientInputRow
                    label="BCC"
                    values={bccEmails}
                    onChange={setBccEmails}
                    directory={directory}
                    disabled={fieldsDisabled}
                    placeholder={`Hidden BCC recipient (@${COMPANY_MAIL_DOMAIN})...`}
                  />
                )}

                <label className="cmail-subject-row">
                  <span className="cmail-field-label">Subject *</span>
                  <input
                    type="text"
                    required
                    maxLength={300}
                    value={subject}
                    disabled={fieldsDisabled}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Enter email subject..."
                  />
                </label>
              </div>

              <div className="cmail-compose-message-scroll">
                <label className="cmail-editor-row">
                  <textarea
                    rows={8}
                    value={bodyText}
                    disabled={fieldsDisabled}
                    onChange={(e) => setBodyText(e.target.value)}
                    placeholder="Write your internal message..."
                  />
                </label>

                {composerSignature && (
                  <div className="cmail-signature-preview" aria-label="Composer digital signature">
                    <div className="cmail-signature-preview-head">
                      <span>
                        <BadgeCheck size={13} /> Digital Signature
                      </span>
                      <small>Added at end of email by {composerSignature.email}</small>
                    </div>
                    <div className="cmail-signature-preview-body">
                      <strong>{composerSignature.name}</strong>
                      <span>{composerSignature.designation} &middot; {composerSignature.company}</span>
                      <small>{composerSignature.email}</small>
                    </div>
                  </div>
                )}

                {attachments.length > 0 && (
                  <div className="cmail-compose-atts">
                    {attachments.map((att) => (
                      <div key={att.id} className="cmail-att-pill">
                        <Paperclip size={12} />
                        <span title={att.file_name}>{att.file_name}</span>
                        <small>{formatMailBytes(att.size_bytes)}</small>
                        <button
                          type="button"
                          aria-label={`Remove ${att.file_name}`}
                          disabled={busy}
                          onClick={() => handleRemoveAttachment(att.id)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {uploadingName && (
                  <div className="cmail-upload-banner">
                    <UploadCloud size={15} /> Uploading &amp; verifying <strong>{uploadingName}</strong>...
                  </div>
                )}

                {errorMsg && (
                  <div className="cmail-alert-error" role="alert">
                    <AlertCircle size={15} />
                    <span>{errorMsg}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="modal-footer cmail-compose-footer">
              <div className="cmail-compose-footer-left">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleAttachFiles}
                />
                <button
                  type="button"
                  className="button button-secondary btn-xs cmail-attach-btn"
                  disabled={fieldsDisabled}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip size={14} /> Attach file <span className="cmail-attach-hint">(25 MB)</span>
                </button>
              </div>
              <div className="cmail-compose-footer-actions">
                <button
                  type="button"
                  className="button button-secondary text-danger"
                  disabled={busy}
                  onClick={requestDiscard}
                >
                  <Trash2 size={14} /> Discard
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={fieldsDisabled}
                  onClick={handleSaveDraft}
                >
                  <Save size={14} /> Save Draft
                </button>
                <button
                  type="submit"
                  className="button button-primary"
                  disabled={fieldsDisabled}
                >
                  <Send size={14} /> {busy ? 'Sending...' : 'Send Email'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      <MailConfirmModal
        open={confirmDiscardOpen}
        title="Discard this draft?"
        message={
          draftId
            ? 'Discarding will permanently delete this saved draft and any attached files.'
            : 'Closing now will discard your unsaved message content.'
        }
        confirmLabel="Discard draft"
        cancelLabel="Keep editing"
        danger
        busy={busy}
        onConfirm={confirmDiscard}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  )
}
