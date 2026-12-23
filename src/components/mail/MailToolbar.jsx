import { ChevronLeft, ChevronRight, RefreshCw, Search, X } from 'lucide-react'

export function MailToolbar({
  title,
  search,
  onSearchChange,
  unreadOnly,
  onToggleUnreadOnly,
  onRefresh,
  loading,
  page,
  limit,
  total,
  itemCount,
  onPageChange,
}) {
  const totalPages = Math.max(1, Math.ceil((total || 0) / (limit || 25)))
  const startIdx = total > 0 ? (page - 1) * limit + 1 : 0
  const endIdx = total > 0 ? Math.min(total, (page - 1) * limit + itemCount) : 0

  return (
    <div className="cmail-toolbar">
      <div className="cmail-toolbar-left">
        <div>
          <h2>{title}</h2>
          <span>
            {loading
              ? 'Loading messages...'
              : total > 0
                ? `${startIdx}–${endIdx} of ${total}`
                : '0 messages'}
          </span>
        </div>
      </div>

      <div className="cmail-toolbar-controls">
        <label className="cmail-search-box" aria-label="Search mailbox messages">
          <Search size={14} />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search subject, sender, body..."
          />
          {search && (
            <button
              type="button"
              className="cmail-search-clear"
              aria-label="Clear search"
              onClick={() => onSearchChange('')}
            >
              <X size={13} />
            </button>
          )}
        </label>

        <button
          type="button"
          className={`button btn-xs ${unreadOnly ? 'button-primary' : 'button-secondary'}`}
          onClick={onToggleUnreadOnly}
          title="Show unread messages only"
        >
          Unread
        </button>

        <button
          type="button"
          className="button button-secondary btn-xs"
          onClick={onRefresh}
          disabled={loading}
          aria-label="Refresh messages"
        >
          <RefreshCw size={13} className={loading ? 'spin-icon' : ''} />
        </button>

        <div className="cmail-pager">
          <button
            type="button"
            className="button button-secondary btn-xs"
            aria-label="Previous page"
            disabled={loading || page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <span className="cmail-page-label">
            {page}/{totalPages}
          </span>
          <button
            type="button"
            className="button button-secondary btn-xs"
            aria-label="Next page"
            disabled={loading || page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}
