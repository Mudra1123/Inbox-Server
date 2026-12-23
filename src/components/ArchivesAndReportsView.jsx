import { useEffect, useState } from 'react'
import {
  Activity, ArrowUpRight, BarChart3, BellRing, BriefcaseBusiness, CalendarDays,
  CheckCheck, ChevronLeft, ChevronRight, Clock3, Download, FileSpreadsheet, FileText,
  Flag, Mail, ShieldCheck, UserPlus, Users,
} from 'lucide-react'
import { api, downloadReportFile } from '../lib/api'
import { formatPortalSmartDate } from '../utils/dateFormat'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028]

const dateLabel = (value) => formatPortalSmartDate(value)

export function ArchivesPage({ clients, projects, users, notify }) {
  const [year, setYear] = useState(2026)
  const [monthIdx, setMonthIdx] = useState('all') // 'all' or 0..11
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [clientId, setClientId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    api.getMonthlyReport({
      year,
      month: startDate || endDate || monthIdx === 'all' ? 'all' : Number(monthIdx) + 1,
      start_date: startDate || undefined,
      end_date: endDate || undefined,
      client_id: clientId,
      employee_id: employeeId,
      project_id: projectId,
    })
      .then((res) => { if (active) setData(res) })
      .catch((err) => notify(err.message))
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [year, monthIdx, startDate, endDate, clientId, employeeId, projectId])

  const selected = data?.selected
  const stats = selected?.stats || {}
  const records = selected?.records || {}
  const isCustomOrAll = Boolean(startDate || endDate || monthIdx === 'all')
  const periodTitle = selected?.month_name || (monthIdx === 'all' ? `Full Year ${year} (All Records)` : `${MONTH_NAMES[monthIdx]} ${year}`)

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">HISTORICAL &amp; ADJUSTABLE ARCHIVES · ALL DATES</div>
          <h1>Monthly archives</h1>
          <p>Explore client onboarding, communications, project delivery, and follow-ups across any month or custom date range.</p>
        </div>
        <div className="heading-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
          <select
            className="filter-select"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Select archive year"
          >
            {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <input
            type="date"
            className="filter-select"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Archive start date"
            title="Start date"
          />
          <input
            type="date"
            className="filter-select"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="Archive end date"
            title="End date"
          />
          {(startDate || endDate) && (
            <button
              type="button"
              className="button button-secondary btn-xs"
              onClick={() => {
                setStartDate('')
                setEndDate('')
              }}
            >
              Clear Dates
            </button>
          )}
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
          <div className="folder-heading">{year} ARCHIVE</div>
          <button
            className={`month-nav-item ${monthIdx === 'all' && !startDate && !endDate ? 'month-selected' : ''}`}
            onClick={() => {
              setStartDate('')
              setEndDate('')
              setMonthIdx('all')
            }}
          >
            <span className="month-abbr">ALL</span>
            <span>All Records ({year})</span>
            {monthIdx === 'all' && !startDate && !endDate && <ChevronRight size={15} />}
          </button>
          {MONTH_NAMES.map((name, index) => (
            <button
              key={name}
              className={`month-nav-item ${!startDate && !endDate && monthIdx === index ? 'month-selected' : ''}`}
              onClick={() => {
                setStartDate('')
                setEndDate('')
                setMonthIdx(index)
              }}
            >
              <span className="month-abbr">{name.slice(0, 3)}</span>
              <span>{name} {year}</span>
              {!startDate && !endDate && monthIdx === index && <ChevronRight size={15} />}
            </button>
          ))}
          <div className="archive-lock">
            <ShieldCheck size={16} />
            <span>Flexible timeline<small>Jan – Dec {year} &amp; custom dates</small></span>
          </div>
        </aside>

        <div className="archive-content">
          <div className="archive-month-header">
            <div>
              <span>ARCHIVE OVERVIEW · {year}</span>
              <h2>{periodTitle}</h2>
            </div>
            <div>
              <button
                className="icon-button"
                aria-label="Previous month"
                onClick={() => setMonthIdx(monthIdx === 'all' ? 11 : Math.max(0, Number(monthIdx) - 1))}
                disabled={isCustomOrAll && monthIdx !== 'all'}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                className="icon-button"
                aria-label="Next month"
                onClick={() => setMonthIdx(monthIdx === 'all' ? 0 : Math.min(11, Number(monthIdx) + 1))}
                disabled={isCustomOrAll && monthIdx !== 'all'}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>

          {loading && !selected ? (
            <div className="panel empty-state">Loading {periodTitle} archive...</div>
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
                      <p>Onboarded in {periodTitle}</p>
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
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No new clients in this period.</p>}
                </section>

                <section className="panel archive-records">
                  <div className="panel-heading">
                    <div>
                      <h2>Projects assigned ({(records.projects || []).length})</h2>
                      <p>Assigned in {periodTitle}</p>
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
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No projects assigned in this period.</p>}
                </section>

                <section className="panel archive-records">
                  <div className="panel-heading">
                    <div>
                      <h2>Communications ({(records.communications || []).length})</h2>
                      <p>Logged in {periodTitle}</p>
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
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No communications logged in this period.</p>}
                </section>

                <section className="panel archive-records">
                  <div className="panel-heading">
                    <div>
                      <h2>Follow-up activities ({(records.follow_ups || []).length})</h2>
                      <p>Scheduled for {periodTitle}</p>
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
                  )) : <p className="muted-empty" style={{ padding: '12px 15px' }}>No follow-up activities in this period.</p>}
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
  { id: 'monthly_activity', title: 'Monthly Activity Report', desc: 'Full 12-month breakdown across your selected year or custom date range.', icon: CalendarDays },
  { id: 'follow_up_report', title: 'Follow-up Report', desc: 'Upcoming, overdue, and completed client follow-up reminders.', icon: Clock3 },
  { id: 'jan_jun_summary', title: 'Executive Period Summary', desc: 'Consolidated summary for any selected year or custom date range.', icon: BarChart3 },
]

export function ReportsPage({ notify }) {
  const [exporting, setExporting] = useState('')
  const [previewClients, setPreviewClients] = useState(null)
  const [year, setYear] = useState(2026)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')

  useEffect(() => {
    api.getClientReport({
      start_date: startDate || undefined,
      end_date: endDate || undefined,
    })
      .then((res) => setPreviewClients(res.report || []))
      .catch(() => {})
  }, [startDate, endDate])

  const handleExport = async (reportType, format) => {
    const key = `${reportType}:${format}`
    setExporting(key)
    try {
      await downloadReportFile({
        reportType,
        format,
        filename: `${reportType}-${new Date().toISOString().slice(0, 10)}.${format}`,
        params: {
          year,
          start_date: startDate || undefined,
          end_date: endDate || undefined,
        },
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
          <div className="eyebrow">INSIGHTS &amp; EXPORTS</div>
          <h1>Reports</h1>
          <p>Generate business reports across any date range and export directly to Excel (.xlsx), PDF (.pdf), or CSV (.csv).</p>
        </div>
        <div className="heading-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
          <select
            className="filter-select"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Report year"
          >
            {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <input
            type="date"
            className="filter-select"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Report start date"
          />
          <input
            type="date"
            className="filter-select"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="Report end date"
          />
          {(startDate || endDate) && (
            <button
              type="button"
              className="button button-secondary btn-xs"
              onClick={() => {
                setStartDate('')
                setEndDate('')
              }}
            >
              Clear Dates
            </button>
          )}
        </div>
      </div>

      <div className="report-summary panel">
        <div className="report-summary-icon"><BarChart3 size={21} /></div>
        <div>
          <h2>Executive Summary ({startDate || endDate ? `${startDate || 'Start'} to ${endDate || 'Present'}` : `Full Year ${year}`})</h2>
          <p>Consolidated roll-up of clients, communications, project assignments, completions, and follow-ups.</p>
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
              <span>Ready to export</span>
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
              <h2>Live client-wise project &amp; communication preview</h2>
              <span>{previewClients.length} clients (all matching records)</span>
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>CLIENT ID</th>
                  <th>COMPANY</th>
                  <th>STATUS</th>
                  <th>ADDED</th>
                  <th>TOTAL PROJECTS</th>
                  <th>COMPLETED</th>
                  <th>ONGOING</th>
                  <th>PENDING</th>
                  <th>COMMUNICATIONS</th>
                  <th>OPEN FOLLOW-UPS</th>
                </tr>
              </thead>
              <tbody>
                {previewClients.map((row) => (
                  <tr key={row.id}>
                    <td>{row.client_code}</td>
                    <td><strong>{row.company_name}</strong> {row.is_demo && <span className="demo-badge">DEMO</span>}</td>
                    <td>{row.status}</td>
                    <td>{dateLabel(row.date_added)}</td>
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
