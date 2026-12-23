import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Lock, Mail, PenSquare, Server, ShieldAlert } from 'lucide-react'
import { api } from '../lib/api'
import { AdminMailServerManager } from './mail/AdminMailServerManager'
import { MailComposeModal } from './mail/MailComposeModal'
import { MailConfirmModal } from './mail/MailConfirmModal'
import { MailMessageDetail } from './mail/MailMessageDetail'
import { MailMessageList } from './mail/MailMessageList'
import { MailSidebar } from './mail/MailSidebar'
import { MailToolbar } from './mail/MailToolbar'

const PAGE_SIZE = 100

function mapViewToQuery(view) {
  if (view === 'Starred') return { folder: 'All', starred: 'true' }
  if (view === 'Archive') return { folder: 'Archived', archived: 'true' }
  return { folder: view }
}

export function CompanyMailPage({
  currentUser,
  notify,
  initialSection = 'mailbox',
  sectionNonce = 0,
  initialSelectedItemId = null,
  quickComposeNonce = 0,
}) {
  const isAdmin = currentUser?.role === 'admin'
  const [section, setSection] = useState(initialSection) // 'mailbox' | 'admin'
  const [provisionSelfNonce, setProvisionSelfNonce] = useState(0)

  const [mailboxState, setMailboxState] = useState(null)
  const [loadingMailbox, setLoadingMailbox] = useState(true)
  const [mailboxError, setMailboxError] = useState('')

  const [activeView, setActiveView] = useState('Inbox')
  const [search, setSearch] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [page, setPage] = useState(1)

  const [listData, setListData] = useState({ items: [], total: 0, page: 1, limit: PAGE_SIZE })
  const [loadingList, setLoadingList] = useState(false)
  const [listError, setListError] = useState('')

  const [selectedItemId, setSelectedItemId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [actionBusy, setActionBusy] = useState(false)

  const [composeState, setComposeState] = useState({
    open: false,
    mode: 'new',
    initialDraft: null,
    referenceMessage: null,
  })

  const [deleteConfirmItem, setDeleteConfirmItem] = useState(null)

  const loadMailboxOverview = useCallback(async () => {
    setLoadingMailbox(true)
    setMailboxError('')
    try {
      const res = await api.getMailOverview()
      setMailboxState(res)
    } catch (err) {
      setMailboxError(err.message || 'Unable to load your mailbox status.')
    } finally {
      setLoadingMailbox(false)
    }
  }, [])

  const loadMessages = useCallback(async () => {
    if (mailboxState?.mailbox?.status !== 'active') return
    setLoadingList(true)
    setListError('')
    try {
      const viewParams = mapViewToQuery(activeView)
      const res = await api.getMailMessages({
        ...viewParams,
        search: search.trim() || undefined,
        unread: unreadOnly ? 'true' : undefined,
        page,
        limit: PAGE_SIZE,
      })
      setListData(res)
    } catch (err) {
      setListError(err.message || 'Unable to load messages.')
    } finally {
      setLoadingList(false)
    }
  }, [mailboxState?.mailbox?.status, activeView, search, unreadOnly, page])

  const loadMessageDetail = useCallback(async (itemId) => {
    if (!itemId) {
      setDetail(null)
      return
    }
    setLoadingDetail(true)
    setDetailError('')
    try {
      const res = await api.getMailMessageDetail(itemId)
      setDetail(res)
      if (res?.item?.is_unread) {
        api.updateMailItemState(itemId, { is_unread: false }).then(() => {
          setListData((prev) => ({
            ...prev,
            items: (prev.items || []).map((row) =>
              row.id === itemId ? { ...row, is_unread: false } : row
            ),
          }))
          setMailboxState((prev) =>
            prev?.counts
              ? {
                  ...prev,
                  counts: {
                    ...prev.counts,
                    InboxUnread: Math.max(0, Number(prev.counts.InboxUnread || 0) - 1),
                  },
                }
              : prev
          )
        }).catch(() => {})
      }
    } catch (err) {
      setDetailError(err.message || 'Unable to open message.')
    } finally {
      setLoadingDetail(false)
    }
  }, [])

  useEffect(() => {
    loadMailboxOverview()
  }, [loadMailboxOverview])

  useEffect(() => {
    if (mailboxState?.mailbox?.status === 'active') {
      loadMessages()
    }
  }, [mailboxState?.mailbox?.status, loadMessages])

  useEffect(() => {
    if (initialSelectedItemId && mailboxState?.mailbox?.status === 'active') {
      setSection('mailbox')
      setSelectedItemId(initialSelectedItemId)
      loadMessageDetail(initialSelectedItemId)
    }
  }, [initialSelectedItemId, mailboxState?.mailbox?.status, loadMessageDetail])

  const openComposeModal = useCallback(() => {
    setComposeState({ open: true, mode: 'new', initialDraft: null, referenceMessage: null })
  }, [])

  useEffect(() => {
    if (quickComposeNonce > 0) {
      openComposeModal()
    }
  }, [quickComposeNonce, openComposeModal])

  useEffect(() => {
    if (sectionNonce > 0) {
      setSection(initialSection === 'admin' && isAdmin ? 'admin' : 'mailbox')
    }
  }, [sectionNonce, initialSection, isAdmin])

  const refreshAllMail = useCallback(async ({ clearSelection = false } = {}) => {
    await loadMailboxOverview()
    await loadMessages()
    if (clearSelection) {
      setSelectedItemId(null)
      setDetail(null)
    } else if (selectedItemId) {
      await loadMessageDetail(selectedItemId)
    }
  }, [loadMailboxOverview, loadMessages, selectedItemId, loadMessageDetail])

  const handleSelectView = (view) => {
    setActiveView(view)
    setPage(1)
    setSelectedItemId(null)
    setDetail(null)
  }

  const handleSelectItem = (item) => {
    setSelectedItemId(item.id)
    loadMessageDetail(item.id)
  }

  const handleToggleStar = async (item) => {
    try {
      const nextStar = !item.is_starred
      await api.updateMailItemState(item.id, { is_starred: nextStar })
      setListData((prev) => ({
        ...prev,
        items: (prev.items || []).map((row) =>
          row.id === item.id ? { ...row, is_starred: nextStar } : row
        ),
      }))
      if (detail?.item?.id === item.id) {
        setDetail((prev) => ({ ...prev, item: { ...prev.item, is_starred: nextStar } }))
      }
    } catch (err) {
      notify(err.message)
    }
  }

  const handleToggleUnread = async (item) => {
    setActionBusy(true)
    try {
      const nextUnread = !item.is_unread
      await api.updateMailItemState(item.id, { is_unread: nextUnread })
      notify(nextUnread ? 'Marked unread' : 'Marked read')
      await refreshAllMail()
    } catch (err) {
      notify(err.message)
    } finally {
      setActionBusy(false)
    }
  }

  const handleToggleArchive = async (item) => {
    setActionBusy(true)
    try {
      const nextArchived = !item.is_archived
      await api.updateMailItemState(item.id, { is_archived: nextArchived })
      notify(nextArchived ? 'Moved to Archive' : 'Restored from Archive')
      setSelectedItemId(null)
      setDetail(null)
      await refreshAllMail()
    } catch (err) {
      notify(err.message)
    } finally {
      setActionBusy(false)
    }
  }

  const handleMoveToTrash = async (item) => {
    setActionBusy(true)
    try {
      await api.updateMailItemState(item.id, { folder: 'Trash' })
      notify('Moved to Trash')
      setSelectedItemId(null)
      setDetail(null)
      await refreshAllMail()
    } catch (err) {
      notify(err.message)
    } finally {
      setActionBusy(false)
    }
  }

  const handleRestore = async (item) => {
    setActionBusy(true)
    try {
      await api.updateMailItemState(item.id, { restore: true })
      notify('Message restored')
      setSelectedItemId(null)
      setDetail(null)
      await refreshAllMail()
    } catch (err) {
      notify(err.message)
    } finally {
      setActionBusy(false)
    }
  }

  const handleConfirmPermanentDelete = async () => {
    if (!deleteConfirmItem) return
    setActionBusy(true)
    try {
      const isDraft = Boolean(deleteConfirmItem.message?.is_draft) || deleteConfirmItem.recipient_role === 'draft'
      if (isDraft && deleteConfirmItem.message?.id) {
        await api.deleteMailDraft(deleteConfirmItem.message.id)
      } else {
        await api.deleteMailItem(deleteConfirmItem.id)
      }
      notify(isDraft ? 'Draft deleted permanently' : 'Message permanently deleted')
      setDeleteConfirmItem(null)
      setSelectedItemId(null)
      setDetail(null)
      await refreshAllMail()
    } catch (err) {
      notify(err.message)
      setDeleteConfirmItem(null)
    } finally {
      setActionBusy(false)
    }
  }

  const handleDownloadAttachment = async (att) => {
    try {
      const res = await api.getMailAttachmentDownloadUrl(att.id)
      window.open(res.signed_url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      notify(err.message || 'Unable to download attachment.')
    }
  }

  const mailbox = mailboxState?.mailbox || null
  const isMailboxActive = mailbox?.status === 'active'
  const domain = mailboxState?.settings?.default_domain || 'tejaskpai.com'

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">INTERNAL CORPORATE EMAIL</div>
          <h1>Company Mail</h1>
          <p>
            Private @{domain} mailboxes, internal threads, and secure attachment storage.
          </p>
        </div>

        <div className="heading-actions">
          <button type="button" className="button button-primary" onClick={openComposeModal}>
            <PenSquare size={15} /> Compose Email
          </button>
          {isAdmin && (
            <div className="cmail-section-tabs" role="tablist" aria-label="Company Mail views">
              <button
                type="button"
                role="tab"
                aria-selected={section === 'mailbox'}
                className={section === 'mailbox' ? 'cmail-tab-active' : ''}
                onClick={() => setSection('mailbox')}
              >
                <Mail size={15} /> My Mailbox
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={section === 'admin'}
                className={section === 'admin' ? 'cmail-tab-active' : ''}
                onClick={() => setSection('admin')}
              >
                <Server size={15} /> Mail Server Manager
              </button>
            </div>
          )}
        </div>
      </div>

      {section === 'admin' && isAdmin ? (
        <AdminMailServerManager
          notify={notify}
          onMailboxUpdated={loadMailboxOverview}
          currentUserId={currentUser?.id || null}
          autoOpenSelfProvisionNonce={provisionSelfNonce}
        />
      ) : loadingMailbox && !mailboxState ? (
        <div className="panel cmail-skeleton-shell" aria-busy="true">
          <div className="skeleton-line skeleton-line-med" />
          <div className="skeleton-block" style={{ marginTop: 14 }} />
        </div>
      ) : mailboxError ? (
        <div className="panel cmail-list-state cmail-error-state" role="alert">
          <AlertTriangle size={26} />
          <strong>Unable to verify your mailbox</strong>
          <span>{mailboxError}</span>
          <button type="button" className="button button-secondary btn-xs" onClick={loadMailboxOverview}>
            Retry
          </button>
        </div>
      ) : !mailbox ? (
        <div className="panel cmail-unprovisioned-card">
          <div className="cmail-empty-icon">
            <Lock size={26} />
          </div>
          <h2>Mailbox Not Provisioned</h2>
          <p>
            No internal <strong>@{domain}</strong> mailbox has been provisioned for your account yet.
            An administrator can create and assign your company mailbox with a 5 GB storage quota.
          </p>
          {isAdmin && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => {
                setSection('admin')
                setProvisionSelfNonce((n) => n + 1)
              }}
            >
              <Server size={15} /> Open Mail Server Manager
            </button>
          )}
        </div>
      ) : !isMailboxActive ? (
        <div className="panel cmail-unprovisioned-card">
          <div className="cmail-empty-icon cmail-warn-icon">
            <ShieldAlert size={26} />
          </div>
          <h2>Mailbox {mailbox.status === 'revoked' ? 'Revoked' : 'Suspended'}</h2>
          <p>
            Your internal mailbox <strong>{mailbox.email_address}</strong> is currently{' '}
            <strong>{mailbox.status}</strong>. Sending, drafting, and reading messages are disabled
            until an administrator reactivates this mailbox.
          </p>
          {isAdmin && (
            <button type="button" className="button button-secondary" onClick={() => setSection('admin')}>
              Manage Mailbox Status
            </button>
          )}
        </div>
      ) : (
        <div className={`panel cmail-shell ${selectedItemId ? 'cmail-detail-open' : ''}`}>
          <MailSidebar
            mailbox={mailbox}
            storage={mailboxState?.storage}
            counts={mailboxState?.counts}
            activeView={activeView}
            onSelectView={handleSelectView}
            onCompose={openComposeModal}
          />

          <div className="cmail-main-split">
            <div className="cmail-list-column">
              <MailToolbar
                title={activeView}
                search={search}
                onSearchChange={(val) => {
                  setSearch(val)
                  setPage(1)
                }}
                unreadOnly={unreadOnly}
                onToggleUnreadOnly={() => {
                  setUnreadOnly((v) => !v)
                  setPage(1)
                }}
                onRefresh={loadMessages}
                loading={loadingList}
                page={page}
                limit={PAGE_SIZE}
                total={listData.total || 0}
                itemCount={(listData.items || []).length}
                onPageChange={setPage}
              />

              <MailMessageList
                items={listData.items || []}
                selectedItemId={selectedItemId}
                loading={loadingList}
                error={listError}
                activeView={activeView}
                search={search}
                onSelectItem={handleSelectItem}
                onToggleStar={handleToggleStar}
                onRetry={loadMessages}
              />
            </div>

            <MailMessageDetail
              detail={detail}
              loading={loadingDetail}
              error={detailError}
              busy={actionBusy}
              onBack={() => {
                setSelectedItemId(null)
                setDetail(null)
              }}
              onReply={(msg) =>
                setComposeState({ open: true, mode: 'reply', initialDraft: null, referenceMessage: msg })
              }
              onForward={(msg) =>
                setComposeState({ open: true, mode: 'forward', initialDraft: null, referenceMessage: msg })
              }
              onEditDraft={(d) =>
                setComposeState({ open: true, mode: 'draft', initialDraft: d.item, referenceMessage: null })
              }
              onToggleStar={handleToggleStar}
              onToggleUnread={handleToggleUnread}
              onToggleArchive={handleToggleArchive}
              onMoveToTrash={handleMoveToTrash}
              onRestore={handleRestore}
              onPermanentDelete={(item) => setDeleteConfirmItem(item)}
              onDownloadAttachment={handleDownloadAttachment}
            />
          </div>
        </div>
      )}

      <MailComposeModal
        open={composeState.open}
        mailbox={mailbox}
        currentUser={currentUser}
        signature={mailboxState?.signature || null}
        isAdmin={isAdmin}
        mailboxLoading={loadingMailbox && !mailboxState}
        mailboxError={mailboxError}
        onOpenMailManager={
          isAdmin
            ? () => {
                setComposeState((prev) => ({ ...prev, open: false }))
                setSection('admin')
                setProvisionSelfNonce((n) => n + 1)
              }
            : null
        }
        initialMode={composeState.mode}
        initialDraft={composeState.initialDraft}
        referenceMessage={composeState.referenceMessage}
        onClose={() => setComposeState((prev) => ({ ...prev, open: false }))}
        onSent={() =>
          refreshAllMail({
            clearSelection: composeState.mode === 'draft' || activeView === 'Drafts',
          })
        }
        onDraftChanged={(reason) =>
          refreshAllMail({
            clearSelection: reason === 'discarded' || activeView === 'Drafts',
          })
        }
        notify={notify}
      />

      <MailConfirmModal
        open={Boolean(deleteConfirmItem)}
        title={deleteConfirmItem?.message?.is_draft ? 'Discard draft permanently?' : 'Delete message permanently?'}
        message="This removes the message from your mailbox permanently. Any unused attachments will be purged from private storage."
        confirmLabel="Delete permanently"
        cancelLabel="Cancel"
        danger
        busy={actionBusy}
        onConfirm={handleConfirmPermanentDelete}
        onCancel={() => setDeleteConfirmItem(null)}
      />
    </>
  )
}
