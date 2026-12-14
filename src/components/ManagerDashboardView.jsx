import {
  Activity, AlertTriangle, BellRing, BriefcaseBusiness, CalendarDays, CheckCheck,
  Clock3, ShieldCheck, TrendingUp, Users,
} from 'lucide-react'
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'

const dateLabel = (value, options = { month: 'short', day: 'numeric' }) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-CA', options).format(new Date(value))
}

export function ManagerDashboardView({ data, user, clients = [], projects = [], users = [], loading, onOpenPage, onNewProject, onCompleteFollowUp }) {
  const k = data?.kpis || {}
  const charts = data?.charts || {}
  const lists = data?.lists || {}

  const kpiCards = [
    { label: 'Team clients', value: k.total_clients ?? clients.length, sub: `${k.active_clients ?? 0} active`, icon: Users, tone: 'blue' },
    { label: 'Total projects', value: k.total_projects ?? projects.length, sub: 'Team portfolio', icon: BriefcaseBusiness, tone: 'blue' },
    { label: 'Ongoing delivery', value: k.ongoing_projects ?? 0, sub: 'In progress / review', icon: TrendingUp, tone: 'violet' },
    { label: 'Completed', value: k.completed_projects ?? 0, sub: 'Completed or delivered', icon: CheckCheck, tone: 'green' },
    { label: 'Pending kickoff', value: k.pending_projects ?? 0, sub: 'New, assigned, on hold', icon: Clock3, tone: 'amber' },
    { label: 'Follow-ups due', value: k.upcoming_follow_ups ?? 0, sub: `${k.overdue_follow_ups ?? 0} overdue`, icon: BellRing, tone: k.overdue_follow_ups > 0 ? 'amber' : 'green', attention: k.overdue_follow_ups > 0 },
  ]

  const staffMembers = users.filter((u) => ['employee', 'manager', 'admin'].includes(u.role) && u.is_active)
  const workloadRows = staffMembers.map((member) => {
    const memberClients = clients.filter((c) => c.assigned_employee_id === member.id).length
    const memberProjects = projects.filter((p) => p.assigned_employee_id === member.id)
    const activeCount = memberProjects.filter((p) => !['Completed', 'Delivered', 'Cancelled'].includes(p.status)).length
    const completedCount = memberProjects.filter((p) => ['Completed', 'Delivered'].includes(p.status)).length
    return {
      ...member,
      clientCount: memberClients,
      totalProjects: memberProjects.length,
      activeCount,
      completedCount,
    }
  })

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">MANAGER WORKSPACE · TEAM & PROJECT OVERSIGHT</div>
          <h1>Manager Dashboard · {user?.full_name?.split(' ')[0] || 'Manager'}</h1>
          <p>Team-wide visibility across Canadian clients, active project workloads, deadlines, and reports.</p>
        </div>
        <div className="heading-actions">
          <button className="button button-secondary" onClick={() => onOpenPage('Reports')}>
            <Activity size={15} /> Team Reports
          </button>
          <button className="button button-secondary" onClick={() => onOpenPage('Monthly archives')}>
            <CalendarDays size={15} /> Jan – Jun 2026
          </button>
          <button className="button button-primary" onClick={onNewProject}>
            Assign project
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="panel empty-state">Loading manager workspace metrics...</div>
      ) : (
        <>
          <div className="kpi-grid kpi-grid-crm">
            {kpiCards.map(({ label, value, sub, icon: Icon, tone, attention }) => (
              <div className="kpi-card" key={label}>
                <div className="kpi-top">
                  <span>{label}</span>
                  <div className={`kpi-icon kpi-${tone}`}><Icon size={17} /></div>
                </div>
                <div className="kpi-value">{value}</div>
                <div className={`kpi-change ${attention ? 'change-attention' : ''}`}>
                  <span className="change-mark">{attention ? '!' : '·'}</span>
                  {sub}
                </div>
              </div>
            ))}
          </div>

          <section className="panel table-panel" style={{ marginTop: 14 }}>
            <div className="panel-heading">
              <div>
                <h2>Team workload overview</h2>
                <p>Assigned clients and project progress by active team member</p>
              </div>
              <button className="text-button" onClick={() => onOpenPage('Projects')}>Manage projects →</button>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>TEAM MEMBER</th>
                    <th>ROLE</th>
                    <th>ASSIGNED CLIENTS</th>
                    <th>ACTIVE PROJECTS</th>
                    <th>COMPLETED</th>
                    <th>TOTAL PROJECTS</th>
                  </tr>
                </thead>
                <tbody>
                  {workloadRows.map((row) => (
                    <tr key={row.id}>
                      <td><strong>{row.full_name}</strong><small style={{ display: 'block', color: '#8a95a5' }}>{row.email}</small></td>
                      <td><span className="status-pill status-assigned">{row.role}</span></td>
                      <td>{row.clientCount}</td>
                      <td>{row.activeCount}</td>
                      <td>{row.completedCount}</td>
                      <td><strong>{row.totalProjects}</strong></td>
                    </tr>
                  ))}
                  {workloadRows.length === 0 && (
                    <tr><td colSpan={6} className="empty-cell">No active team members found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <div className="dashboard-charts" style={{ marginTop: 14 }}>
            <section className="panel chart-panel">
              <div className="panel-heading">
                <div>
                  <h2>Monthly project assignments</h2>
                  <p>Team assigned vs completed projects</p>
                </div>
              </div>
              <div className="chart-area">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.monthly_project_assignments || []} barGap={5} margin={{ top: 12, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid stroke="#eef1f5" vertical={false} />
                    <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: '#9299a7', fontSize: 11 }} dy={8} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#9299a7', fontSize: 11 }} />
                    <Tooltip contentStyle={{ border: '1px solid #e8ebf0', borderRadius: 10, fontSize: 12 }} />
                    <Bar dataKey="assigned" fill="#5978d6" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="completed" fill="#3e9b77" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="panel chart-panel">
              <div className="panel-heading">
                <div>
                  <h2>Client-wise project distribution</h2>
                  <p>Top clients across the team portfolio</p>
                </div>
              </div>
              <div className="chart-area">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.client_project_distribution || []} layout="vertical" margin={{ top: 4, right: 12, left: 10, bottom: 0 }}>
                    <CartesianGrid stroke="#eef1f5" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#9299a7', fontSize: 10 }} />
                    <YAxis type="category" dataKey="client" width={90} axisLine={false} tickLine={false} tick={{ fill: '#546176', fontSize: 10 }} />
                    <Tooltip contentStyle={{ border: '1px solid #e8ebf0', borderRadius: 10, fontSize: 12 }} />
                    <Bar dataKey="total" fill="#5978d6" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <div className="dashboard-bottom">
            <section className="panel recent-panel">
              <div className="panel-heading">
                <div>
                  <h2>Team follow-ups</h2>
                  <p>Overdue and upcoming client reminders</p>
                </div>
                <button className="text-button" onClick={() => onOpenPage('Follow-ups')}>View all →</button>
              </div>
              {(lists.overdue_follow_ups || []).length > 0 && (
                <div className="overdue-callout">
                  <AlertTriangle size={14} />
                  <strong>{lists.overdue_follow_ups.length} overdue follow-up{lists.overdue_follow_ups.length > 1 ? 's' : ''}</strong>
                </div>
              )}
              <div className="recent-list">
                {[...(lists.overdue_follow_ups || []).map((f) => ({ ...f, _overdue: true })), ...(lists.upcoming_follow_ups || [])]
                  .slice(0, 6)
                  .map((fu) => (
                    <div className="followup-dash-row" key={fu.id}>
                      <div className={`deadline-date ${fu._overdue ? 'text-danger' : ''}`}>
                        {dateLabel(fu.due_date, { day: '2-digit', month: 'short' }).split(' ').reverse().join(' ')}
                      </div>
                      <div className="recent-copy">
                        <div>
                          <strong>{fu.title}</strong>
                          <span className={`priority-pill ${fu._overdue ? 'pill-overdue' : 'pill-upcoming'}`}>
                            {fu._overdue ? 'Overdue' : 'Upcoming'}
                          </span>
                        </div>
                        <small>{fu.client?.company_name} · {fu.assigned_employee?.full_name || 'Unassigned'}</small>
                      </div>
                      <button className="button button-secondary btn-xs" onClick={() => onCompleteFollowUp(fu.id)}>
                        Complete
                      </button>
                    </div>
                  ))}
                {(lists.overdue_follow_ups || []).length === 0 && (lists.upcoming_follow_ups || []).length === 0 && (
                  <p className="muted-empty" style={{ padding: '14px 0' }}>No pending follow-ups.</p>
                )}
              </div>
            </section>

            <section className="panel project-side-panel">
              <div className="panel-heading">
                <div>
                  <h2>Upcoming deadlines</h2>
                  <p>Active team project milestones</p>
                </div>
                <button className="text-button" onClick={() => onOpenPage('Projects')}>All projects →</button>
              </div>
              {(lists.upcoming_deadlines || []).length ? (
                lists.upcoming_deadlines.map((project) => (
                  <div className="deadline-row" key={project.id}>
                    <div className="deadline-date">
                      {dateLabel(project.deadline, { day: '2-digit', month: 'short' }).split(' ').reverse().join(' ')}
                    </div>
                    <div className="deadline-info">
                      <strong>{project.name}</strong>
                      <span>{project.client?.company_name || '—'} · {project.status}</span>
                    </div>
                    <span className={`priority-pill priority-${String(project.priority || 'normal').toLowerCase()}`}>{project.priority}</span>
                  </div>
                ))
              ) : (
                <p className="muted-empty" style={{ padding: '12px 0' }}>No upcoming deadlines.</p>
              )}
            </section>
          </div>

          <div className="demo-note">
            <ShieldCheck size={14} /> Manager Workspace · Role administration, system settings, and Gmail OAuth require Administrator permissions.
          </div>
        </>
      )}
    </>
  )
}
