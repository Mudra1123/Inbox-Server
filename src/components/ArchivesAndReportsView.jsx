import { useEffect, useState } from 'react'
import {
  Activity, ArrowUpRight, BarChart3, BellRing, BriefcaseBusiness, CalendarDays,
  CheckCheck, ChevronLeft, ChevronRight, Clock3, Download, FileSpreadsheet, FileText,
  Flag, Mail, ShieldCheck, UserPlus, Users,
} from 'lucide-react'
import { api, downloadReportFile } from '../lib/api'

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June']

const dateLabel = (value) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value))
}

export function ArchivesPage({ clients, projects, users, notify }) {
  const [monthIdx, setMonthIdx] = useState(5) // 0=Jan .. 5=Jun
  const [clientId, setClientId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    api.getMonthlyReport({
      month: monthIdx + 1,
      client_id: clientId,
      employee_id: employeeId,
      project_id: projectId,
    })
      .then((res) => { if (active) setData(res) })
      .catch((err) => notify(err.message))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [monthIdx, clientId, employeeId, projectId])

  const selected = data?.selected
  const stats = selected?.stats || {}
  const records = selected?.records || {}

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">HISTORICAL RECORDS · JAN 1 – JUN 30, 2026</div>
          <h1>Monthly archives</h1>
          <p>Explore database-backed client onboarding, communications, project delivery, and follow-ups by month.</p>
        </div>
        <div className="heading-actions">
          <select className="filter-select" value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="Filter archive by client">
            <option value="">All clients</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
          </select>
          <select className="filter-select" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} aria-label="Filter archive by employee">
            <option value="">All employees</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
          <select className="filter-select" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Filter archive by project">
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}
          </select>
        </div>
      </div>

      <div className="archive-layout">
        <aside className="panel month-nav">
          <div className="folder-heading">2026 ARCHIVE</div>
          {MONTH_NAMES.map((name, index) => (
            <button
              key={name}
              className={`month-nav-item ${monthIdx === index ? 'month-selected' : ''}`}
              onClick={() => setMonthIdx(index)}
            >
              <span className="month-abbr">{name.slice(0, 3)}</span>
              <span>{name} 2026</span>
              {monthIdx === index && <ChevronRight size={15} />}
            </button>
          ))}
          <div className="archive-lock">
            <ShieldCheck size={16} />
            <span>Live database<small>Actual PostgreSQL dates</small></span>
          </div>
        </aside>

        <div className="archive-content">
          <div className="archive-month-header">
            <div>
              <span>MONTHLY OVERVIEW · 2026</span>
              <h2>{MONTH_NAMES[monthIdx]} 2026</h2>
            </div>
            <div>
              <button className="icon-button" aria-label="Previous month" onClick={() => setMonthIdx(Math.max(0, monthIdx - 1))} disabled={monthIdx === 0}>
                <ChevronLeft size={17} />
              </button>
              <button className="icon-button" aria-label="Next month" onClick={() => setMonthIdx(Math.min(5, monthIdx + 1))} disabled={monthIdx === 5}>
                <ChevronRight size={17} />
              </button>
            </div>
          </div>

          {loading && !selected ? (
            <div className="panel empty-state">Loading {MONTH_NAMES[monthIdx]} 2026 archive...</div>
          ) : (
            <>
              <div className="archive-stat-grid">
                {[
                  ['New clients', stats.new_clients ?? 0, 'blue', Users],
                  ['Client communications', stats.client_communications ?? 0, 'purple', Mail],
                  ['Projects assigned', stats.projects_assigned ?? 0, 'blue', BriefcaseBusiness],
                  ['Projects completed', stats.projects_completed ?? 0, 'green', CheckCheck],
                  ['Projects delivered', stats.projects_delivered ?? 0, 'purple', Flag],
                  ['Pending projects', stats.pending_projects ?? 0, 'amber', Clock3],
                  ['Follow-up activities', stats.follow_up_activities ?? 0, 'green', BellRing],
                ].map(([label, value, tone, Icon]) => (
                  <div className="archive-stat panel" key={label}>
                    <div className={`kpi-icon kpi-${tone}`}><Icon size={16} /></div>
                    <strong>{value}</strong>
                    <span>{label}</span>
                  </div>
                ))}
              </div>

              <div className="archive-details-grid">
                <section className="panel archive-records">
                  <div className="panel-heading">
                    <div>
                      <h2>New clients ({(records.clients || []).length})</h2>
                      <p>Onboarded during {MONTH_NAMES[monthIdx]} 2026</p>
                    </div>
                  </div>
                  {(records.clients || []).length ? records.clients.map((c) => (
                    <div className="archive-record" key={c.id}>
                      <div className="avatar avatar-blue">{c.name.slice(0, 2).toUpperCase()}</div>
                      <div>
                        <strong>{c.company_name} {c.is_demo && <span className="demo-badge">DEMO</span>}</strong>
                        <span>{c.name} · {dateLabel(c.date_added)}</span>
                      </div>
                    </div>
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No new clients in this month.</p>}
                </section>

                <section className="panel archive-records">
                  <div className="panel-heading">
                    <div>
                      <h2>Projects assigned ({(records.projects || []).length})</h2>
                      <p>Assigned in {MONTH_NAMES[monthIdx]} 2026</p>
                    </div>
                  </div>
                  {(records.projects || []).length ? records.projects.map((p) => (
                    <div className="archive-record" key={p.id}>
                      <div className="avatar avatar-purple">{p.project_code.slice(-2)}</div>
                      <div>
                        <strong>{p.name} {p.is_demo && <span className="demo-badge">DEMO</span>}</strong>
                        <span>{p.client?.company_name} · {p.status} · {dateLabel(p.assigned_date)}</span>
                      </div>
                    </div>
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No projects assigned in this month.</p>}
                </section>

                <section className="panel archive-records">
                  <div className="panel-heading">
                    <div>
                      <h2>Communications ({(records.communications || []).length})</h2>
                      <p>Logged in {MONTH_NAMES[monthIdx]} 2026</p>
                    </div>
                  </div>
                  {(records.communications || []).length ? records.communications.map((cm) => (
                    <div className="archive-record" key={cm.id}>
                      <div className="avatar avatar-green">{cm.communication_type.slice(0, 2).toUpperCase()}</div>
                      <div>
                        <strong>{cm.subject}</strong>
                        <span>{cm.client?.company_name} · {cm.communication_type} · {dateLabel(cm.occurred_at)}</span>
                      </div>
                    </div>
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No communications logged in this month.</p>}
                </section>

                <section className="panel archive-records">
                  <div className="panel-heading">
                    <div>
                      <h2>Follow-up activities ({(records.follow_ups || []).length})</h2>
                      <p>Scheduled for {MONTH_NAMES[monthIdx]} 2026</p>
                    </div>
                  </div>
                  {(records.follow_ups || []).length ? records.follow_ups.map((fu) => (
                    <div className="archive-record" key={fu.id}>
                      <div className="avatar avatar-gold">FU</div>
                      <div>
                        <strong>{fu.title}</strong>
                        <span>{fu.client?.company_name} · {fu.status} · Due {dateLabel(fu.due_date)}</span>
                      </div>
                    </div>
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No follow-up activities in this month.</p>}
                </section>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}

const REPORT_DEFS = [
  { id: 'client_database', title: 'Client Database Report', desc: 'Complete Canadian client directory with status, contacts, and assigned owners.', icon: Users },
  { id: 'lead_report', title: 'Lead Report', desc: 'Lead pipeline stages, estimated value, follow-up dates, and conversion status.', icon: UserPlus },
  { id: 'project_assignment', title: 'Project Assignment Report', desc: 'Assignments, owners, priorities, categories, and project deadlines.', icon: Activity },
  { id: 'project_completion', title: 'Project Completion Report', desc: 'Completed and delivered projects with delivery dates and links.', icon: CheckCheck },
  { id: 'client_wise_project', title: 'Client-wise Project Report', desc: 'Project count breakdown (total, completed, ongoing, pending) per client.', icon: BriefcaseBusiness },
  { id: 'monthly_activity', title: 'Monthly Activity Report', desc: 'Month-by-month breakdown for January through June 2026.', icon: CalendarDays },
  { id: 'follow_up_report', title: 'Follow-up Report', desc: 'Upcoming, overdue, and completed client follow-up reminders.', icon: Clock3 },
  { id: 'jan_jun_summary', title: 'January–June 2026 Summary', desc: 'Consolidated six-month historical executive summary.', icon: BarChart3 },
]

export function ReportsPage({ notify }) {
  const [exporting, setExporting] = useState('')
  const [previewClients, setPreviewClients] = useState(null)

  useEffect(() => {
    api.getClientReport()
      .then((res) => setPreviewClients(res.report || []))
      .catch(() => {})
  }, [])

  const handleExport = async (reportType, format) => {
    const key = `${reportType}:${format}`
    setExporting(key)
    try {
      await downloadReportFile({
        reportType,
        format,
        filename: `${reportType}-${new Date().toISOString().slice(0, 10)}.${format}`,
      })
      notify(`Exported ${reportType} as ${format.toUpperCase()}`)
    } catch (err) {
      notify(err.message)
    } finally {
      setExporting('')
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">INSIGHTS & EXPORTS</div>
          <h1>Reports</h1>
          <p>Generate real database reports and export directly to Excel (.xlsx), PDF (.pdf), or CSV (.csv).</p>
        </div>
      </div>

      <div className="report-summary panel">
        <div className="report-summary-icon"><BarChart3 size={21} /></div>
        <div>
          <h2>January–June 2026 Executive Summary</h2>
          <p>Consolidated roll-up of clients, communications, project assignments, completions, and follow-ups from PostgreSQL.</p>
        </div>
        <div className="export-btn-group">
          <button className="button button-secondary" disabled={Boolean(exporting)} onClick={() => handleExport('jan_jun_summary', 'csv')}>
            <Download size={14} /> CSV
          </button>
          <button className="button button-secondary" disabled={Boolean(exporting)} onClick={() => handleExport('jan_jun_summary', 'xlsx')}>
            <FileSpreadsheet size={14} /> Excel
          </button>
          <button className="button button-primary" disabled={Boolean(exporting)} onClick={() => handleExport('jan_jun_summary', 'pdf')}>
            <FileText size={14} /> PDF
          </button>
        </div>
      </div>

      <div className="report-grid">
        {REPORT_DEFS.map(({ id, title, desc, icon: Icon }) => (
          <article className="report-card panel" key={id}>
            <div className="report-card-icon"><Icon size={18} /></div>
            <h3>{title}</h3>
            <p>{desc}</p>
            <div className="report-card-footer">
              <span>Live PostgreSQL</span>
              <div className="export-btn-group">
                <button disabled={Boolean(exporting)} onClick={() => handleExport(id, 'csv')}>CSV</button>
                <button disabled={Boolean(exporting)} onClick={() => handleExport(id, 'xlsx')}>Excel</button>
                <button disabled={Boolean(exporting)} onClick={() => handleExport(id, 'pdf')}>PDF <ArrowUpRight size={12} /></button>
              </div>
            </div>
          </article>
        ))}
      </div>

      {previewClients && (
        <section className="panel table-panel" style={{ marginTop: 14 }}>
          <div className="table-heading">
            <div>
              <h2>Live client-wise project & communication preview</h2>
              <span>{previewClients.length} clients in database</span>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>CLIENT ID</th>
                  <th>COMPANY</th>
                  <th>STATUS</th>
                  <th>TOTAL PROJECTS</th>
                  <th>COMPLETED</th>
                  <th>ONGOING</th>
                  <th>PENDING</th>
                  <th>COMMUNICATIONS</th>
                  <th>OPEN FOLLOW-UPS</th>
                </tr>
              </thead>
              <tbody>
                {previewClients.slice(0, 10).map((row) => (
                  <tr key={row.id}>
                    <td>{row.client_code}</td>
                    <td><strong>{row.company_name}</strong> {row.is_demo && <span className="demo-badge">DEMO</span>}</td>
                    <td>{row.status}</td>
                    <td>{row.total_projects}</td>
                    <td>{row.completed_projects}</td>
                    <td>{row.ongoing_projects}</td>
                    <td>{row.pending_projects}</td>
                    <td>{row.total_communications}</td>
                    <td>{row.open_follow_ups}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}
