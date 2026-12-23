import { useMemo, useState } from 'react'
import {
  AlertCircle, AlertTriangle, ArrowRight, BarChart3, BriefcaseBusiness,
  CalendarDays, Check, CheckCircle2, Clock3, HardDrive, Inbox, Mail, Plus, Send, Users,
} from 'lucide-react'
import { buildDashboardMetrics } from '../data/mailDashboardMetrics'
import { matchesDateRange, formatPortalSmartDate } from '../utils/dateFormat'
import { formatMailBytes } from './mail/mailUtils'

function DashboardSkeleton() {
  return (
    <div className="dk-skeleton-stack" aria-busy="true" aria-label="Loading dashboard">
      <div className="dk-card dk-kpi-strip-skel">
        <div className="skeleton-block" style={{ height: 68 }} />
      </div>
      <div className="dk-ops-grid">
        <div className="dk-card" style={{ padding: 20 }}>
          <div className="skeleton-line skeleton-line-short" />
          <div className="skeleton-block" style={{ height: 132, marginTop: 14 }} />
        </div>
        <div className="dk-card" style={{ padding: 20 }}>
          <div className="skeleton-line skeleton-line-short" />
          <div className="skeleton-block" style={{ height: 132, marginTop: 14 }} />
        </div>
      </div>
      <div className="dk-card" style={{ padding: 20 }}>
        <div className="skeleton-line skeleton-line-med" />
        <div className="skeleton-block" style={{ height: 220, marginTop: 16 }} />
      </div>
    </div>
  )
}

function formatDate(val) {
  return formatPortalSmartDate(val)
}

function DashboardDateFilterBar({ startDate, endDate, onChangeStart, onChangeEnd, onClear }) {
  return (
    <div className="dk-card" style={{ padding: '10px 14px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: '#334155' }}>
        <CalendarDays size={15} />
        <span>Date Range</span>
        <span style={{ fontWeight: 400, color: '#64748b' }}>
          {startDate || endDate ? `${startDate || 'All'} to ${endDate || 'Present'}` : 'All dates (no record limit)'}
        </span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#475569' }}>
          <span>From</span>
          <input
            type="date"
            aria-label="Dashboard start date"
            className="filter-select"
            style={{ minWidth: 136 }}
            value={startDate}
            onChange={(e) => onChangeStart(e.target.value)}
          />
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#475569' }}>
          <span>To</span>
          <input
            type="date"
            aria-label="Dashboard end date"
            className="filter-select"
            style={{ minWidth: 136 }}
            value={endDate}
            onChange={(e) => onChangeEnd(e.target.value)}
          />
        </label>
        {(startDate || endDate) && (
          <button type="button" className="button button-secondary btn-xs" onClick={onClear}>
            All Dates
          </button>
        )}
      </div>
    </div>
  )
}

function EmployeeDashboard({
  data,
  user,
  clients = [],
  projects = [],
  followUps = [],
  mailOverview = null,
  loading = false,
  error = '',
  onRetry,
  onCompleteFollowUp,
  onOpenPage,
  onOpenMailManager,
  startDate = '',
  endDate = '',
  onChangeStart,
  onChangeEnd,
  onClearDates,
}) {
  const showInitialSkeleton = loading && !data && projects.length === 0 && followUps.length === 0
  if (showInitialSkeleton) {
    return (
      <div className="dk-dashboard">
        <DashboardSkeleton />
      </div>
    )
  }

  const today = new Date().toISOString().slice(0, 10)
  const kpis = data?.kpis || {}

  const scopedClients = (startDate || endDate)
    ? clients.filter((c) => matchesDateRange(c.date_added || c.created_at, startDate, endDate))
    : clients
  const scopedProjects = (startDate || endDate)
    ? projects.filter((p) => matchesDateRange(p.assigned_date || p.start_date || p.deadline || p.created_at, startDate, endDate))
    : projects
  const scopedFollowUps = (startDate || endDate)
    ? followUps.filter((f) => matchesDateRange(f.due_date || f.created_at, startDate, endDate))
    : followUps

  const assignedClientsCount = (startDate || endDate) ? scopedClients.length : (scopedClients.length || Number(kpis.total_clients || 0))
  const activeProjects = scopedProjects.filter((p) => !['Completed', 'Delivered', 'Cancelled'].includes(p.status))
  const completedProjects = scopedProjects.filter((p) => ['Completed', 'Delivered'].includes(p.status))

  const pendingTasks = scopedFollowUps.filter((f) => f.status === 'Pending' && (!f.due_date || f.due_date >= today))
  const overdueTasks = scopedFollowUps.filter((f) => f.status === 'Pending' && f.due_date && f.due_date < today)
  const completedTasks = scopedFollowUps.filter((f) => f.status === 'Completed')
  const meetingFollowUps = scopedFollowUps.filter(
    (f) => f.status === 'Pending' && (f.item_type === 'meeting_follow_up' || /meeting/i.test(String(f.title || '')))
  )

  const mailbox = mailOverview?.mailbox || null
  const storage = mailOverview?.storage || null
  const unreadCompanyMail = Number(mailOverview?.counts?.InboxUnread || 0)
  const quotaPct = storage?.quota_bytes
    ? Math.min(100, Math.round((Number(storage.used_bytes || 0) / Number(storage.quota_bytes)) * 100))
    : 0

  return (
    <div className="dk-dashboard">
      <DashboardDateFilterBar
        startDate={startDate}
        endDate={endDate}
        onChangeStart={onChangeStart}
        onChangeEnd={onChangeEnd}
        onClear={onClearDates}
      />
      {error && (
        <div className="cmail-alert-error" role="alert">
          <AlertCircle size={15} style={{ flex: 'none' }} />
          <span style={{ flex: 1 }}>Unable to refresh workspace metrics: {error}</span>
          {onRetry && (
            <button type="button" className="button button-secondary btn-xs" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}

      <section className="dk-card dk-kpi-strip" aria-label="Employee workspace metrics">
        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-purple" aria-hidden="true">
            <Users size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">MY ASSIGNED CLIENTS</span>
            <strong className="dk-metric tabular-nums">{assignedClientsCount}</strong>
          </div>
        </div>

        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-emerald" aria-hidden="true">
            <BriefcaseBusiness size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">MY ACTIVE PROJECTS</span>
            <strong className="dk-metric tabular-nums">{activeProjects.length || Number(kpis.ongoing_projects || 0)}</strong>
          </div>
        </div>

        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-amber" aria-hidden="true">
            <Clock3 size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">PENDING / OVERDUE TASKS</span>
            <strong className="dk-metric tabular-nums">
              {pendingTasks.length + overdueTasks.length}
              <small style={{ fontSize: 12, fontWeight: 500, marginLeft: 6, color: '#b45309' }}>
                ({overdueTasks.length} overdue)
              </small>
            </strong>
          </div>
        </div>

        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-emerald" aria-hidden="true">
            <CheckCircle2 size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">COMPLETED TASKS</span>
            <strong className="dk-metric tabular-nums">{completedTasks.length || Number(kpis.completed_follow_ups || 0)}</strong>
          </div>
        </div>
      </section>

      <section className="dk-ops-grid" aria-label="Employee mailbox and assigned projects">
        <article className="dk-card dk-ops-card">
          <div className="dk-ops-head">
            <div className="dk-ops-title-wrap">
              <span className="dk-ops-icon dk-tint-purple" aria-hidden="true">
                <Mail size={16} />
              </span>
              <div>
                <h2>My Company Mailbox</h2>
                <p>{mailbox?.email_address || 'Personal @tejaskpai.com mailbox status'}</p>
              </div>
            </div>
            <button type="button" className="dk-link-btn" onClick={() => onOpenPage?.('Company Mail')}>
              Open Mail <ArrowRight size={13} />
            </button>
          </div>

          {mailbox ? (
            <>
              <div className="dk-stat-row">
                <div className="dk-stat-item">
                  <span className="dk-label">STATUS</span>
                  <strong className="dk-text-emerald" style={{ textTransform: 'capitalize' }}>{mailbox.status}</strong>
                </div>
                <div className="dk-stat-item">
                  <span className="dk-label">UNREAD</span>
                  <strong className="tabular-nums">{unreadCompanyMail}</strong>
                </div>
                <div className="dk-stat-item">
                  <span className="dk-label">QUOTA USED</span>
                  <strong className="tabular-nums">
                    {formatMailBytes(storage?.used_bytes || 0)}
                  </strong>
                </div>
              </div>
              <div className="dk-util-block">
                <div className="dk-util-row">
                  <span className="dk-label">STORAGE CAPACITY</span>
                  <strong className="tabular-nums">
                    {formatMailBytes(storage?.used_bytes || 0)} / {formatMailBytes(storage?.quota_bytes || 5 * 1024 ** 3)}
                  </strong>
                </div>
                <div className="dk-util-track" role="progressbar" aria-valuenow={quotaPct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="dk-util-fill dk-fill-purple" style={{ width: `${quotaPct}%` }} />
                </div>
              </div>
            </>
          ) : (
            <div className="empty-state" style={{ padding: '18px 0' }}>
              <HardDrive size={20} />
              <strong>Mailbox not provisioned yet</strong>
              <span>Ask your TEJASKP AI SOFTWARE administrator to provision your `@tejaskpai.com` mailbox.</span>
            </div>
          )}

          <div className="dk-ops-foot">
            <span className="dk-muted-foot">Signed in as {user?.full_name || 'Employee'}</span>
            <button type="button" className="dk-btn dk-btn-purple" onClick={() => onOpenPage?.('Company Mail')}>
              <Mail size={14} /> Company Mail
            </button>
          </div>
        </article>

        <article className="dk-card dk-ops-card">
          <div className="dk-ops-head">
            <div className="dk-ops-title-wrap">
              <span className="dk-ops-icon dk-tint-emerald" aria-hidden="true">
                <BriefcaseBusiness size={16} />
              </span>
              <div>
                <h2>My Assigned Projects</h2>
                <p>{scopedProjects.length} total ({completedProjects.length} completed)</p>
              </div>
            </div>
            <button type="button" className="dk-link-btn" onClick={() => onOpenPage?.('Projects')}>
              View Projects <ArrowRight size={13} />
            </button>
          </div>

          {scopedProjects.length > 0 ? (
            <div className="emp-project-list" style={{ marginTop: 8 }}>
              {scopedProjects.map((proj) => (
                <div key={proj.id} className="emp-project-item">
                  <div>
                    <strong>{proj.name}</strong>
                    <div style={{ fontSize: 12, color: '#6b7280' }}>
                      {proj.client?.company_name || 'Assigned client'} · Due {formatDate(proj.deadline)}
                    </div>
                  </div>
                  <span className="status-pill status-progress">{proj.status}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state" style={{ padding: '18px 0' }}>
              <BriefcaseBusiness size={20} />
              <strong>No assigned projects yet</strong>
              <span>Projects assigned to you will appear here automatically.</span>
            </div>
          )}
        </article>
      </section>

      <section className="dk-ops-grid" aria-label="Tasks and meeting follow-ups">
        <article className="dk-card dk-ops-card">
          <div className="dk-ops-head">
            <div className="dk-ops-title-wrap">
              <span className="dk-ops-icon dk-tint-amber" aria-hidden="true">
                <CalendarDays size={16} />
              </span>
              <div>
                <h2>Upcoming Meeting Follow-ups &amp; Pending Tasks</h2>
                <p>{overdueTasks.length} overdue · {pendingTasks.length} upcoming · {meetingFollowUps.length} meeting follow-up(s)</p>
              </div>
            </div>
            <button type="button" className="dk-link-btn" onClick={() => onOpenPage?.('Follow-ups')}>
              All Tasks <ArrowRight size={13} />
            </button>
          </div>

          {overdueTasks.length + pendingTasks.length > 0 ? (
            <div className="emp-project-list" style={{ marginTop: 8 }}>
              {[...overdueTasks, ...pendingTasks].map((fu) => {
                const isOverdue = Boolean(fu.due_date && fu.due_date < today)
                return (
                  <div key={fu.id} className="emp-project-item">
                    <div>
                      <strong>{fu.title}</strong>
                      <div style={{ fontSize: 12, color: isOverdue ? '#dc2626' : '#6b7280' }}>
                        {fu.client?.company_name || 'Client'} · Due {formatDate(fu.due_date)} {isOverdue ? '· Overdue' : ''}
                      </div>
                    </div>
                    {onCompleteFollowUp && (
                      <button
                        type="button"
                        className="button button-secondary btn-xs"
                        onClick={() => onCompleteFollowUp(fu.id)}
                      >
                        <Check size={12} /> Complete
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="empty-state" style={{ padding: '18px 0' }}>
              <CheckCircle2 size={20} />
              <strong>No pending tasks</strong>
              <span>All assigned tasks and meeting follow-ups are up to date.</span>
            </div>
          )}
        </article>

        <article className="dk-card dk-ops-card">
          <div className="dk-ops-head">
            <div className="dk-ops-title-wrap">
              <span className="dk-ops-icon dk-tint-neutral" aria-hidden="true">
                <Users size={16} />
              </span>
              <div>
                <h2>My Assigned Clients &amp; Completed History</h2>
                <p>{scopedClients.length} assigned client(s) · {completedTasks.length} completed task(s)</p>
              </div>
            </div>
            <button type="button" className="dk-link-btn" onClick={() => onOpenPage?.('Leads')}>
              Clients &amp; Leads <ArrowRight size={13} />
            </button>
          </div>

          {scopedClients.length > 0 ? (
            <div className="emp-project-list" style={{ marginTop: 8 }}>
              {scopedClients.map((cl) => (
                <div key={cl.id} className="emp-project-item">
                  <div>
                    <strong>{cl.company_name || cl.name}</strong>
                    <div style={{ fontSize: 12, color: '#6b7280' }}>{cl.email}</div>
                  </div>
                  <span className="client-status client-active"><i />{cl.status}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state" style={{ padding: '18px 0' }}>
              <Users size={20} />
              <strong>No assigned clients yet</strong>
              <span>Assigned clients and completed task history stay scoped strictly to your account.</span>
            </div>
          )}
        </article>
      </section>
    </div>
  )
}

export function DashboardView({
  data,
  user = null,
  users = [],
  clients = [],
  projects = [],
  followUps = [],
  mailOverview = null,
  adminMailboxes = [],
  gmailStatus = null,
  loading = false,
  error = '',
  onRetry,
  onCompleteFollowUp,
  onOpenPage,
  onOpenMailManager,
  onDateFilterChange,
}) {
  const [chartTab, setChartTab] = useState('projects')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')

  const metrics = useMemo(
    () =>
      buildDashboardMetrics({
        data,
        users,
        clients,
        projects,
        mailOverview,
        adminMailboxes,
        gmailStatus,
      }),
    [data, users, clients, projects, mailOverview, adminMailboxes, gmailStatus]
  )

  const bars = useMemo(() => {
    if (chartTab === 'projects') {
      return metrics.projectActivitySeries.map((pt) => {
        const primary = pt.assigned
        const secondary = pt.completed
        const total = primary + secondary
        return {
          dateLabel: pt.dateLabel,
          primary,
          secondary,
          total,
          totalFormatted: total.toLocaleString('en-US'),
          tooltip: `${pt.dateLabel}: ${primary} assigned · ${secondary} completed`,
        }
      })
    }
    if (chartTab === 'workload') {
      const list = metrics.employeeWorkloadSeries.length > 0
        ? metrics.employeeWorkloadSeries
        : [{ dateLabel: 'Team', fullName: 'Team', active: metrics.projectsSummary.active, completed: metrics.projectsSummary.completed }]
      return list.map((pt) => {
        const primary = pt.active
        const secondary = pt.completed
        const total = primary + secondary
        return {
          dateLabel: pt.dateLabel,
          primary,
          secondary,
          total,
          totalFormatted: total.toLocaleString('en-US'),
          tooltip: `${pt.fullName || pt.dateLabel}: ${primary} active · ${secondary} completed`,
        }
      })
    }
    const isVolume = chartTab === 'volume'
    return metrics.forecast14Days.map((pt) => {
      const primary = isVolume ? pt.sent : pt.mailboxMb
      const secondary = isVolume ? pt.received : pt.archiveMb
      const total = primary + secondary
      return {
        dateLabel: pt.dateLabel,
        primary,
        secondary,
        total,
        totalFormatted: isVolume ? total.toLocaleString('en-US') : `${total}`,
        tooltip: `${pt.dateLabel}: ${primary} + ${secondary} = ${total}`,
      }
    })
  }, [chartTab, metrics])

  const handleStartChange = (nextStart) => {
    setStartDate(nextStart)
    onDateFilterChange?.({ start_date: nextStart, end_date: endDate })
  }

  const handleEndChange = (nextEnd) => {
    setEndDate(nextEnd)
    onDateFilterChange?.({ start_date: startDate, end_date: nextEnd })
  }

  const handleClearDates = () => {
    setStartDate('')
    setEndDate('')
    onDateFilterChange?.({ start_date: '', end_date: '' })
  }

  if (user?.role === 'employee') {
    return (
      <EmployeeDashboard
        data={data}
        user={user}
        clients={clients}
        projects={projects}
        followUps={followUps}
        mailOverview={mailOverview}
        loading={loading}
        error={error}
        onRetry={onRetry}
        onCompleteFollowUp={onCompleteFollowUp}
        onOpenPage={onOpenPage}
        onOpenMailManager={onOpenMailManager}
        startDate={startDate}
        endDate={endDate}
        onChangeStart={handleStartChange}
        onChangeEnd={handleEndChange}
        onClearDates={handleClearDates}
      />
    )
  }

  const showInitialSkeleton = loading && !data && !mailOverview && users.length === 0
  if (showInitialSkeleton) {
    return (
      <div className="dk-dashboard">
        <DashboardSkeleton />
      </div>
    )
  }

  const maxTotal = Math.max(...bars.map((b) => b.total), 1)

  return (
    <div className="dk-dashboard">
      <DashboardDateFilterBar
        startDate={startDate}
        endDate={endDate}
        onChangeStart={handleStartChange}
        onChangeEnd={handleEndChange}
        onClear={handleClearDates}
      />
      {error && (
        <div className="cmail-alert-error" role="alert">
          <AlertCircle size={15} style={{ flex: 'none' }} />
          <span style={{ flex: 1 }}>Unable to load live dashboard metrics: {error}</span>
          {onRetry && (
            <button type="button" className="button button-secondary btn-xs" onClick={onRetry}>
              Retry
            </button>
          )}
        </div>
      )}

      <section className="dk-card dk-kpi-strip" aria-label="Mail server key metrics">
        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-emerald" aria-hidden="true">
            <Send size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">EMAILS SENT</span>
            <strong className="dk-metric tabular-nums">
              {metrics.kpis.emailsSent.toLocaleString('en-US')}
            </strong>
          </div>
        </div>

        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-purple" aria-hidden="true">
            <Inbox size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">EMAILS RECEIVED</span>
            <strong className="dk-metric tabular-nums">
              {metrics.kpis.emailsReceived.toLocaleString('en-US')}
            </strong>
          </div>
        </div>

        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-emerald" aria-hidden="true">
            <CheckCircle2 size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">DELIVERY RATE</span>
            <strong className="dk-metric tabular-nums">{metrics.kpis.deliveryRate}</strong>
          </div>
        </div>

        <div className="dk-kpi-cell">
          <div className="dk-kpi-icon dk-tint-amber" aria-hidden="true">
            <AlertTriangle size={16} />
          </div>
          <div className="dk-kpi-copy">
            <span className="dk-label">BOUNCE RATE</span>
            <strong className="dk-metric tabular-nums">{metrics.kpis.bounceRate}</strong>
          </div>
        </div>
      </section>

      <section className="dk-ops-grid" aria-label="Projects delivery and mailbox capacity">
        <article className="dk-card dk-ops-card">
          <div className="dk-ops-head">
            <div className="dk-ops-title-wrap">
              <span className="dk-ops-icon dk-tint-emerald" aria-hidden="true">
                <BriefcaseBusiness size={16} />
              </span>
              <div>
                <h2>Projects &amp; Delivery</h2>
                <p>Client project progress across team assignments</p>
              </div>
            </div>
            <button
              type="button"
              className="dk-link-btn"
              onClick={() => onOpenPage?.('Projects')}
            >
              View All <ArrowRight size={13} />
            </button>
          </div>

          <div className="dk-stat-row">
            <div className="dk-stat-item">
              <span className="dk-label">TOTAL</span>
              <strong className="tabular-nums">{metrics.projectsSummary.total}</strong>
            </div>
            <div className="dk-stat-item">
              <span className="dk-label">ACTIVE</span>
              <strong className="tabular-nums dk-text-amber">{metrics.projectsSummary.active}</strong>
            </div>
            <div className="dk-stat-item">
              <span className="dk-label">COMPLETED</span>
              <strong className="tabular-nums dk-text-emerald">{metrics.projectsSummary.completed}</strong>
            </div>
          </div>

          <div className="dk-util-block">
            <div className="dk-util-row">
              <span className="dk-label">COMPLETION RATE</span>
              <strong className="tabular-nums">{metrics.projectsSummary.completionRate}%</strong>
            </div>
            <div className="dk-util-track" role="progressbar" aria-valuenow={metrics.projectsSummary.completionRate} aria-valuemin={0} aria-valuemax={100} aria-label="Project completion rate">
              <div className="dk-util-fill dk-fill-emerald" style={{ width: `${metrics.projectsSummary.completionRate}%` }} />
            </div>
          </div>

          <div className="dk-ops-foot">
            <span className="dk-muted-foot">{metrics.projectsSummary.statusNote}</span>
            <button
              type="button"
              className="dk-btn dk-btn-emerald"
              onClick={() => onOpenPage?.('Projects')}
            >
              <Plus size={14} /> Open Projects
            </button>
          </div>
        </article>

        <article className="dk-card dk-ops-card">
          <div className="dk-ops-head">
            <div className="dk-ops-title-wrap">
              <span className="dk-ops-icon dk-tint-purple" aria-hidden="true">
                <Mail size={16} />
              </span>
              <div>
                <h2>Mailboxes</h2>
                <p>Provisioned @{metrics.primaryDomain} accounts and seat capacity</p>
              </div>
            </div>
            <button
              type="button"
              className="dk-link-btn"
              onClick={() => onOpenPage?.('Company Mail')}
            >
              View All <ArrowRight size={13} />
            </button>
          </div>

          <div className="dk-stat-row">
            <div className="dk-stat-item">
              <span className="dk-label">TOTAL</span>
              <strong className="tabular-nums">{metrics.mailboxes.total}</strong>
            </div>
            <div className="dk-stat-item">
              <span className="dk-label">IN USE</span>
              <strong className="tabular-nums dk-text-purple">{metrics.mailboxes.inUse}</strong>
            </div>
            <div className="dk-stat-item">
              <span className="dk-label">AVAILABLE</span>
              <strong className="tabular-nums dk-text-emerald">{metrics.mailboxes.available}</strong>
            </div>
          </div>

          <div className="dk-util-block">
            <div className="dk-util-row">
              <span className="dk-label">UTILIZATION</span>
              <strong className="tabular-nums">{metrics.mailboxes.utilization}%</strong>
            </div>
            <div className="dk-util-track" role="progressbar" aria-valuenow={metrics.mailboxes.utilization} aria-valuemin={0} aria-valuemax={100} aria-label="Mailbox utilization">
              <div className="dk-util-fill dk-fill-purple" style={{ width: `${metrics.mailboxes.utilization}%` }} />
            </div>
          </div>

          <div className="dk-ops-foot">
            <span className="dk-muted-foot">{metrics.mailboxes.statusNote}</span>
            <button
              type="button"
              className="dk-btn dk-btn-purple"
              onClick={() => (onOpenMailManager ? onOpenMailManager() : onOpenPage?.('Company Mail'))}
            >
              <Plus size={14} /> Add Mailbox
            </button>
          </div>
        </article>
      </section>

      <section className="dk-card dk-analytics-card" aria-label="Portal project, team, and mail analytics">
        <div className="dk-ops-head dk-analytics-head">
          <div className="dk-ops-title-wrap">
            <span className="dk-ops-icon dk-tint-neutral" aria-hidden="true">
              <BarChart3 size={16} />
            </span>
            <div>
              <h2>Portal Activity &amp; Mail Analytics</h2>
              <p>Live projects, team workload, and @{metrics.primaryDomain} mail telemetry</p>
            </div>
          </div>
          <button
            type="button"
            className="dk-link-btn"
            onClick={() => onOpenPage?.('Reports')}
          >
            View Details <ArrowRight size={13} />
          </button>
        </div>

        <div className="dk-analytics-summary">
          <div className="dk-summary-item">
            <span className="dk-label">PROJECTS &amp; CLIENTS</span>
            <strong className="tabular-nums">
              {metrics.projectsSummary.total} projects
              <small> · {metrics.projectsSummary.clientsTotal} clients</small>
            </strong>
          </div>
          <div className="dk-summary-item">
            <span className="dk-label">ACTIVE MAILBOXES</span>
            <strong className="tabular-nums">{metrics.mailboxes.inUse}</strong>
          </div>
          <div className="dk-summary-item">
            <span className="dk-label">STORAGE USED</span>
            <strong className="tabular-nums">
              {metrics.storage.usedLabel}
              <small> / {metrics.storage.quotaLabel}</small>
            </strong>
          </div>
          <div className="dk-summary-item">
            <span className="dk-label">INBOX SYNC &amp; UNREAD</span>
            <strong className="tabular-nums">
              {metrics.unreadCount} unread
              <small> · {metrics.totalSyncedMessages} synced messages</small>
            </strong>
          </div>
        </div>

        <div className="dk-analytics-toolbar">
          <div className="dk-segmented" role="tablist" aria-label="Analytics metric mode">
            <button
              type="button"
              role="tab"
              aria-selected={chartTab === 'projects'}
              className={chartTab === 'projects' ? 'is-active' : ''}
              onClick={() => setChartTab('projects')}
            >
              Projects &amp; Delivery
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartTab === 'workload'}
              className={chartTab === 'workload' ? 'is-active' : ''}
              onClick={() => setChartTab('workload')}
            >
              Team Workload
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartTab === 'volume'}
              className={chartTab === 'volume' ? 'is-active' : ''}
              onClick={() => setChartTab('volume')}
            >
              Mail Volume
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartTab === 'storage'}
              className={chartTab === 'storage' ? 'is-active' : ''}
              onClick={() => setChartTab('storage')}
            >
              Storage Usage
            </button>
          </div>

          <div className="dk-dot-legend">
            {chartTab === 'projects' ? (
              <>
                <span><i className="dk-dot dk-dot-emerald" /> Assigned</span>
                <span><i className="dk-dot dk-dot-purple" /> Completed</span>
              </>
            ) : chartTab === 'workload' ? (
              <>
                <span><i className="dk-dot dk-dot-emerald" /> Active</span>
                <span><i className="dk-dot dk-dot-purple" /> Completed</span>
              </>
            ) : chartTab === 'volume' ? (
              <>
                <span><i className="dk-dot dk-dot-emerald" /> Sent</span>
                <span><i className="dk-dot dk-dot-purple" /> Received</span>
              </>
            ) : (
              <>
                <span><i className="dk-dot dk-dot-emerald" /> Mailbox (MB)</span>
                <span><i className="dk-dot dk-dot-purple" /> Archive (MB)</span>
              </>
            )}
          </div>
        </div>

        <div className="dk-bar-chart" role="img" aria-label="Portal analytics stacked bar chart">
          {bars.map((bar) => {
            const totalHeightPct = bar.total > 0 ? Math.max(8, Math.round((bar.total / maxTotal) * 100)) : 8
            const primarySharePct = bar.total > 0 ? Math.round((bar.primary / bar.total) * 100) : 50
            const secondarySharePct = 100 - primarySharePct
            return (
              <div
                key={bar.dateLabel}
                className="dk-bar-col"
                title={bar.tooltip}
              >
                <div className="dk-bar-stage">
                  <div className="dk-bar-stack" style={{ height: `${totalHeightPct}%` }}>
                    <div className="dk-bar-seg dk-seg-secondary" style={{ height: `${secondarySharePct}%` }} />
                    <div className="dk-bar-seg dk-seg-primary" style={{ height: `${primarySharePct}%` }} />
                  </div>
                </div>
                <span className="dk-bar-val tabular-nums">{bar.totalFormatted}</span>
                <span className="dk-bar-date">{bar.dateLabel}</span>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
