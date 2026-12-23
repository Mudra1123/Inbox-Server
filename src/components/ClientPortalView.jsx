import { useState } from 'react'
import {
  BriefcaseBusiness, Building2, CheckCheck, Clock3, Download, ExternalLink,
  FileText, FolderKanban, LogOut, Menu, ShieldCheck, User,
} from 'lucide-react'
import { api } from '../lib/api'
import brandLogo from '../assets/tejaskp-logo.jpg'
import { formatPortalSmartDate } from '../utils/dateFormat'

const dateLabel = (value) => formatPortalSmartDate(value)

export function ClientPortalView({ portalData, currentUser, loading, onRefresh, onLogout, notify }) {
  const [tab, setTab] = useState('Overview')
  const [mobileNav, setMobileNav] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState(null)

  const client = portalData?.client || null
  const projects = portalData?.projects || []
  const updates = portalData?.updates || []
  const documents = portalData?.documents || []

  const completedCount = projects.filter((p) => ['Completed', 'Delivered'].includes(p.status)).length
  const activeCount = projects.filter((p) => !['Completed', 'Delivered', 'Cancelled'].includes(p.status)).length
  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null

  const handleDownload = async (projectId, docId) => {
    try {
      const res = await api.getClientPortalDocumentDownloadUrl(projectId, docId)
      if (res.signed_url) {
        window.open(res.signed_url, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      notify(err.message)
    }
  }

  const navItems = [
    { label: 'Overview', icon: FolderKanban },
    { label: 'My Projects', icon: BriefcaseBusiness },
    { label: 'Deliverables', icon: FileText },
    { label: 'Account Profile', icon: Building2 },
  ]

  const initials = currentUser?.avatar_initials || (currentUser?.full_name || 'CL').slice(0, 2).toUpperCase()

  return (
    <div className="app-shell">
      {mobileNav && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="workspace-icon workspace-icon-brand">
            <img src={brandLogo} alt="TEJASKP AI SOFTWARE logo" className="brand-logo-img" />
          </div>
          <span className="brand-name">TEJASKP AI SOFTWARE</span>
        </div>

        <div className="workspace-switch">
          <div className="workspace-icon">C</div>
          <div className="workspace-copy">
            <strong>{client?.company_name || 'Client Portal'}</strong>
            <span>Authorized Client View</span>
          </div>
        </div>

        <nav className="side-nav">
          <div className="nav-section">CLIENT PORTAL</div>
          {navItems.map(({ label, icon: Icon }) => (
            <button
              key={label}
              className={`nav-item ${tab === label ? 'nav-active' : ''}`}
              onClick={() => { setTab(label); setMobileNav(false) }}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button className="help-link" onClick={onLogout}>
            <LogOut size={16} /> Sign out
          </button>
          <div className="user-profile">
            <div className="avatar avatar-navy">{initials}</div>
            <div className="profile-copy">
              <strong>{currentUser?.full_name || client?.name || 'Client'}</strong>
              <span>Client Portal · Verified</span>
            </div>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="mobile-menu icon-button" aria-label="Open menu" onClick={() => setMobileNav(true)}>
            <Menu size={20} />
          </button>
          <div className="breadcrumb">
            <span>Client Portal</span>
            <span>·</span>
            <strong>{tab}</strong>
          </div>
          <div className="topbar-actions">
            <button className="button button-secondary btn-xs" onClick={onRefresh}>
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </header>

        <div className="content">
          {!client ? (
            <div className="panel empty-state" style={{ padding: 28 }}>
              <ShieldCheck size={22} />
              <strong>Client record not linked yet</strong>
              <span>An Administrator must link your client portal account to your company profile before project records appear.</span>
            </div>
          ) : (
            <>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">CLIENT PORTAL · {client.client_code}</div>
                  <h1>Welcome, {client.name}</h1>
                  <p>{client.company_name} · Project milestones, progress updates, and approved deliverables.</p>
                </div>
              </div>

              {tab === 'Overview' && (
                <>
                  <div className="kpi-grid kpi-grid-crm">
                    <div className="kpi-card">
                      <div className="kpi-top"><span>Total projects</span><div className="kpi-icon kpi-blue"><BriefcaseBusiness size={17} /></div></div>
                      <div className="kpi-value">{projects.length}</div>
                      <div className="kpi-change">Linked to {client.company_name}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-top"><span>In progress</span><div className="kpi-icon kpi-violet"><Clock3 size={17} /></div></div>
                      <div className="kpi-value">{activeCount}</div>
                      <div className="kpi-change">Active deliverables</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-top"><span>Completed / Delivered</span><div className="kpi-icon kpi-green"><CheckCheck size={17} /></div></div>
                      <div className="kpi-value">{completedCount}</div>
                      <div className="kpi-change">{documents.length} deliverable file(s)</div>
                    </div>
                  </div>

                  <section className="panel table-panel" style={{ marginTop: 14 }}>
                    <div className="panel-heading">
                      <div>
                        <h2>Recent project progress updates</h2>
                        <p>Milestone status updates for your projects</p>
                      </div>
                    </div>
                    <div style={{ padding: '0 18px 16px' }}>
                      {updates.length ? updates.map((u) => {
                        const proj = projects.find((p) => p.id === u.project_id)
                        return (
                          <div className="client-project-row" key={u.id}>
                            <div>
                              <strong>{proj ? `${proj.project_code} · ${proj.name}` : 'Project update'}</strong>
                              <span>{u.update_text} · {dateLabel(u.created_at)}</span>
                            </div>
                            <span className="status-pill status-progress">{u.status_after || 'Update'} ({u.progress_percent ?? 0}%)</span>
                          </div>
                        )
                      }) : <p className="muted-empty" style={{ paddingTop: 12 }}>No progress updates published yet.</p>}
                    </div>
                  </section>
                </>
              )}

              {tab === 'My Projects' && (
                <section className="panel table-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Your authorized projects ({projects.length})</h2>
                      <p>Click any project to view progress updates and deliverables</p>
                    </div>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>PROJECT</th>
                          <th>CATEGORY</th>
                          <th>STATUS</th>
                          <th>PROGRESS</th>
                          <th>DEADLINE</th>
                          <th>DELIVERY</th>
                        </tr>
                      </thead>
                      <tbody>
                        {projects.map((p) => (
                          <tr key={p.id} onClick={() => setSelectedProjectId(p.id)} style={{ cursor: 'pointer' }}>
                            <td><strong>{p.project_code} — {p.name}</strong></td>
                            <td>{p.category}</td>
                            <td><span className="status-pill status-progress">{p.status}</span></td>
                            <td>{p.progress ?? 0}%</td>
                            <td>{dateLabel(p.deadline)}</td>
                            <td>
                              {/^https?:\/\//i.test(p.final_delivery_link || '') ? (
                                <a href={p.final_delivery_link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                                  Open link <ExternalLink size={12} />
                                </a>
                              ) : 'Pending'}
                            </td>
                          </tr>
                        ))}
                        {projects.length === 0 && (
                          <tr><td colSpan={6} className="empty-cell">No projects assigned to your account yet.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {tab === 'Deliverables' && (
                <section className="panel table-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Approved deliverables & documents ({documents.length})</h2>
                      <p>Secure time-limited downloads from private storage</p>
                    </div>
                  </div>
                  <div style={{ padding: '0 18px 16px' }}>
                    {documents.length ? documents.map((d) => {
                      const proj = projects.find((p) => p.id === d.project_id)
                      return (
                        <div className="client-project-row" key={d.id}>
                          <div>
                            <strong>{d.file_name}</strong>
                            <span>{proj ? `${proj.project_code} · ${proj.name}` : ''} · {dateLabel(d.created_at)}</span>
                          </div>
                          <button className="button button-secondary btn-xs" onClick={() => handleDownload(d.project_id, d.id)}>
                            <Download size={12} /> Download
                          </button>
                        </div>
                      )
                    }) : <p className="muted-empty" style={{ paddingTop: 12 }}>No deliverable files available yet.</p>}
                  </div>
                </section>
              )}

              {tab === 'Account Profile' && (
                <section className="panel" style={{ padding: 20 }}>
                  <div className="drawer-section-heading">
                    <h2><User size={16} style={{ display: 'inline', marginRight: 6 }} />Client profile ({client.client_code})</h2>
                    <span className="status-pill status-complete">{client.status}</span>
                  </div>
                  <div className="form-grid" style={{ marginTop: 12 }}>
                    <label>Contact name<input value={client.name || ''} readOnly /></label>
                    <label>Company name<input value={client.company_name || ''} readOnly /></label>
                    <label>Email address<input value={client.email || ''} readOnly /></label>
                    <label>Phone<input value={client.phone || '—'} readOnly /></label>
                    <label>Location<input value={[client.city, client.country].filter(Boolean).join(', ') || 'Canada'} readOnly /></label>
                    <label>Company address<input value={client.company_address || '—'} readOnly /></label>
                  </div>
                </section>
              )}

              {selectedProject && (
                <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedProjectId(null) }}>
                  <aside className="email-drawer">
                    <div className="drawer-toolbar">
                      <span className="eyebrow">{selectedProject.project_code}</span>
                      <button className="icon-button" onClick={() => setSelectedProjectId(null)}>×</button>
                    </div>
                    <div className="drawer-message">
                      <h2>{selectedProject.name}</h2>
                      <p className="muted-empty">{selectedProject.description || 'No description provided.'}</p>
                      <div className="drawer-subpanel">
                        <h3>Status & progress</h3>
                        <p><strong>{selectedProject.status}</strong> · {selectedProject.progress ?? 0}% complete · Deadline {dateLabel(selectedProject.deadline)}</p>
                        {/^https?:\/\//i.test(selectedProject.final_delivery_link || '') && (
                          <p style={{ marginTop: 8 }}>
                            <a href={selectedProject.final_delivery_link} target="_blank" rel="noreferrer">
                              View Final Deliverable <ExternalLink size={12} />
                            </a>
                          </p>
                        )}
                      </div>
                      <div className="drawer-subpanel">
                        <h3>Deliverable documents</h3>
                        {documents.filter((d) => d.project_id === selectedProject.id).length ? (
                          documents.filter((d) => d.project_id === selectedProject.id).map((d) => (
                            <div className="client-project-row" key={d.id}>
                              <strong>{d.file_name}</strong>
                              <button className="button button-secondary btn-xs" onClick={() => handleDownload(selectedProject.id, d.id)}>
                                <Download size={12} /> Download
                              </button>
                            </div>
                          ))
                        ) : <p className="muted-empty">No files attached.</p>}
                      </div>
                    </div>
                  </aside>
                </div>
              )}

              <div className="demo-note" style={{ marginTop: 16 }}>
                <ShieldCheck size={14} /> Client Portal · Showing only records authorized for {client.company_name}.
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
