import {
  Activity, AlertTriangle, BellRing, BriefcaseBusiness, CalendarDays, CheckCheck, Clock3,
  Mail, Plus, ShieldCheck, TrendingUp, UserPlus, Users,
} from 'lucide-react'
import { GmailIntegrationPanel } from './GmailIntegrationPanel'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from 'recharts'

const dateLabel = (value, options = { month: 'short', day: 'numeric' }) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-CA', options).format(new Date(value))
}

export function DashboardView({ data, user, gmailStatus, gmailCallbackNotice, loading, onOpenPage, onNewProject, onCompleteFollowUp, onRefreshGmail, notify }) {
  const k = data?.kpis || {}
  const charts = data?.charts || {}
  const lists = data?.lists || {}

  const kpiCards = [
    { label: 'Total clients', value: k.total_clients ?? 0, sub: `${k.active_clients ?? 0} active`, icon: Users, tone: 'blue' },
    { label: 'Total leads', value: k.total_leads ?? 0, sub: `${k.lead_conversion_rate ?? 0}% conversion rate`, icon: UserPlus, tone: 'violet' },
    { label: 'Active clients', value: k.active_clients ?? 0, sub: 'Canadian portfolio', icon: Activity, tone: 'green' },
    { label: 'Total projects', value: k.total_projects ?? 0, sub: 'Jan–Jun 2026 & ongoing', icon: BriefcaseBusiness, tone: 'blue' },
    { label: 'Completed', value: k.completed_projects ?? 0, sub: 'Completed or delivered', icon: CheckCheck, tone: 'green' },
    { label: 'Ongoing', value: k.ongoing_projects ?? 0, sub: 'In progress / review', icon: TrendingUp, tone: 'violet' },
    { label: 'Pending', value: k.pending_projects ?? 0, sub: 'New, assigned, on hold', icon: Clock3, tone: 'amber' },
    { label: 'Total conversations', value: k.total_conversations ?? 0, sub: `${k.communication_logs_count ?? 0} logs · ${k.email_conversations ?? 0} threads`, icon: Mail, tone: 'blue' },
    { label: 'Upcoming follow-ups', value: k.upcoming_follow_ups ?? 0, sub: `${k.overdue_follow_ups ?? 0} overdue`, icon: BellRing, tone: k.overdue_follow_ups > 0 ? 'amber' : 'green', attention: k.overdue_follow_ups > 0 },
  ]

  const completionTotal = (charts.project_completion_stats || []).reduce((acc, s) => acc + s.value, 0)
  const completedCount = k.completed_projects ?? 0
  const completionPct = completionTotal ? Math.round((completedCount / completionTotal) * 100) : 0

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">COMPANY INBOX & CRM PORTAL · REAL-TIME DATABASE</div>
          <h1>Welcome back, {user?.full_name?.split(' ')[0] || 'Team'}</h1>
          <p>Live PostgreSQL metrics across clients, leads, projects, communications, and follow-ups.</p>
        </div>
        <div className="heading-actions">
          <button className="button button-secondary" onClick={() => onOpenPage('Monthly archives')}>
            <CalendarDays size={15} /> Jan – Jun 2026 Archives
          </button>
          <button className="button button-primary" onClick={onNewProject}>
            <Plus size={16} /> New project
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="panel empty-state">Loading live CRM metrics from Supabase...</div>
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

          <GmailIntegrationPanel
            gmailStatus={gmailStatus}
            callbackNotice={gmailCallbackNotice}
            onRefresh={onRefreshGmail}
            notify={notify}
          />

          <div className="dashboard-charts">
            <section className="panel chart-panel">
              <div className="panel-heading">
                <div>
                  <h2>Monthly project assignments</h2>
                  <p>Assigned vs completed projects · Jan – Jun 2026</p>
                </div>
              </div>
              <div className="chart-legend">
                <span><i className="legend-dot legend-blue" /> Assigned</span>
                <span><i className="legend-dot legend-light" /> Completed</span>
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
                  <h2>Client growth</h2>
                  <p>Cumulative Canadian client acquisition · Jan – Jun 2026</p>
                </div>
              </div>
              <div className="chart-legend">
                <span><i className="legend-dot legend-blue" /> Total clients</span>
                <span><i className="legend-dot legend-light" /> New clients</span>
              </div>
              <div className="chart-area">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts.client_growth || []} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="clientGrowthFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#5978d6" stopOpacity={0.18} />
                        <stop offset="100%" stopColor="#5978d6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="#eef1f5" vertical={false} />
                    <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: '#9299a7', fontSize: 11 }} dy={8} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#9299a7', fontSize: 11 }} />
                    <Tooltip contentStyle={{ border: '1px solid #e8ebf0', borderRadius: 10, fontSize: 12 }} />
                    <Area type="monotone" dataKey="total_clients" stroke="#5978d6" strokeWidth={2.2} fill="url(#clientGrowthFill)" />
                    <Area type="monotone" dataKey="new_clients" stroke="#3e9b77" strokeWidth={2} fill="transparent" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <div className="dashboard-charts-three">
            <section className="panel chart-panel">
              <div className="panel-heading">
                <div>
                  <h2>Project completion statistics</h2>
                  <p>Portfolio status breakdown</p>
                </div>
              </div>
              <div className="health-visual" style={{ marginTop: 14 }}>
                <div className="donut-wrap">
                  <ResponsiveContainer width={116} height={116}>
                    <PieChart>
                      <Pie
                        data={(charts.project_completion_stats || []).length ? charts.project_completion_stats : [{ name: 'None', value: 1, color: '#e9edf2' }]}
                        dataKey="value"
                        innerRadius={39}
                        outerRadius={54}
                        paddingAngle={3}
                        stroke="none"
                      >
                        {((charts.project_completion_stats || []).length ? charts.project_completion_stats : [{ name: 'None', value: 1, color: '#e9edf2' }]).map((item) => (
                          <Cell key={item.name} fill={item.color} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="donut-label">
                    <strong>{completionPct}%</strong>
                    <span>completed</span>
                  </div>
                </div>
                <div className="health-legend">
                  {(charts.project_completion_stats || []).length ? (
                    charts.project_completion_stats.map((item) => (
                      <div key={item.name}>
                        <i style={{ backgroundColor: item.color }} />
                        {item.name}
                        <strong>{item.value}</strong>
                      </div>
                    ))
                  ) : (
                    <div>No projects recorded yet</div>
                  )}
                </div>
              </div>
            </section>

            <section className="panel chart-panel">
              <div className="panel-heading">
                <div>
                  <h2>Client-wise project distribution</h2>
                  <p>Top clients by total projects</p>
                </div>
              </div>
              <div className="chart-area" style={{ height: 185, marginTop: 10 }}>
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

            <section className="panel chart-panel">
              <div className="panel-heading">
                <div>
                  <h2>Lead conversion statistics</h2>
                  <p>Pipeline stages ({k.lead_conversion_rate ?? 0}% converted)</p>
                </div>
              </div>
              <div className="chart-area" style={{ height: 185, marginTop: 10 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.lead_conversion_stats || []} margin={{ top: 6, right: 4, left: -24, bottom: 0 }}>
                    <CartesianGrid stroke="#eef1f5" vertical={false} />
                    <XAxis dataKey="stage" axisLine={false} tickLine={false} tick={{ fill: '#9299a7', fontSize: 9 }} />
                    <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#9299a7', fontSize: 10 }} />
                    <Tooltip contentStyle={{ border: '1px solid #e8ebf0', borderRadius: 10, fontSize: 12 }} />
                    <Bar dataKey="count" fill="#8066be" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <div className="dashboard-bottom">
            <section className="panel recent-panel">
              <div className="panel-heading">
                <div>
                  <h2>Follow-ups: Overdue & upcoming</h2>
                  <p>Stay on top of scheduled client reminders</p>
                </div>
                <button className="text-button" onClick={() => onOpenPage('Follow-ups')}>Manage all →</button>
              </div>

              {(lists.overdue_follow_ups || []).length > 0 && (
                <div className="overdue-callout">
                  <AlertTriangle size={14} />
                  <strong>{lists.overdue_follow_ups.length} overdue follow-up{lists.overdue_follow_ups.length > 1 ? 's' : ''} require attention</strong>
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
                  <p className="muted-empty" style={{ padding: '14px 0' }}>No pending follow-ups scheduled.</p>
                )}
              </div>
            </section>

            <section className="panel project-side-panel">
              <div className="panel-heading">
                <div>
                  <h2>Upcoming project deadlines</h2>
                  <p>Active deliverables & recent communications</p>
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

              <div className="deadlines-heading" style={{ marginTop: 12 }}>
                <h3>Recent communication logs</h3>
                <button className="text-button" onClick={() => onOpenPage('Communications')}>View all</button>
              </div>
              {(lists.recent_communications || []).slice(0, 3).map((cm) => (
                <div className="deadline-row" key={cm.id}>
                  <div className="deadline-date">{dateLabel(cm.occurred_at, { day: '2-digit', month: 'short' }).split(' ').reverse().join(' ')}</div>
                  <div className="deadline-info">
                    <strong>{cm.subject}</strong>
                    <span>{cm.client?.company_name} · {cm.communication_type}</span>
                  </div>
                </div>
              ))}
            </section>
          </div>

          <div className="demo-note">
            <ShieldCheck size={14} /> Connected to Supabase PostgreSQL · Sample seed records are marked with a <code>DEMO</code> badge.
          </div>
        </>
      )}
    </>
  )
}
