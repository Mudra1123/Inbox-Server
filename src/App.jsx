import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity, Archive, BarChart3, Bell, BellRing, BriefcaseBusiness, CalendarDays,
  Check, Inbox, LayoutDashboard, LogOut, Mail, Menu, MessageSquare,
  PanelLeftClose, PanelLeftOpen, PenSquare, Plus, Search, Send, Settings, UserCheck, UserPlus, Users,
} from 'lucide-react'
import { isFrontendSupabaseConfigured, supabase } from './lib/supabase'
import { api, setUnauthorizedHandler } from './lib/api'
import { formatPortalDateTime } from './utils/dateFormat'
import { AuthGate, FirstLoginPasswordSetup } from './components/AuthGate'
import { getGmailCallbackNotice } from './components/GmailIntegrationPanel'
import { DashboardView } from './components/DashboardView'
import { EmployeesPage } from './components/EmployeesView'
import { LeadsPage } from './components/LeadsView'
import { ProjectsPage, UpdatesPage } from './components/ProjectsView'
import { CommunicationsPage, FollowUpsPage } from './components/CommunicationsAndFollowUpsView'
import { ArchivesPage, ReportsPage } from './components/ArchivesAndReportsView'
import { ConversationsPage, InboxPage, SettingsPage } from './components/InboxAndSettingsView'
import { CompanyMailPage } from './components/CompanyMailPage'
import { ProfileSettingsView } from './components/ProfileSettingsView'
import brandLogo from './assets/tejaskp-logo.jpg'

export const ADMIN_ONLY_PAGES = new Set([
  'Email inbox',
  'Conversations',
  'Employees',
  'Monthly archives',
  'Reports',
  'Settings',
])

export const PORTAL_NAVIGATION = [
  { id: 'Dashboard', label: 'Dashboard', employeeLabel: 'My Dashboard', icon: LayoutDashboard, section: 'MAIN' },
  { id: 'Company Mail', label: 'Company Mail', employeeLabel: 'Company Mail', icon: Send },
  { id: 'Email inbox', label: 'Email inbox', icon: Inbox },
  { id: 'Conversations', label: 'Conversations', icon: Mail },
  { id: 'Employees', label: 'Employees', icon: Users, section: 'WORKSPACE' },
  { id: 'Leads', label: 'Clients & Leads', employeeLabel: 'Clients & Leads', icon: UserPlus },
  { id: 'Projects', label: 'Projects', employeeLabel: 'My Projects', icon: BriefcaseBusiness },
  { id: 'Project updates', label: 'Project updates', employeeLabel: 'Project Updates', icon: Activity },
  { id: 'Communications', label: 'Communications', employeeLabel: 'Communications', icon: MessageSquare },
  { id: 'Follow-ups', label: 'Follow-ups', employeeLabel: 'Follow-ups', icon: BellRing },
  { id: 'Monthly archives', label: 'Monthly archives', icon: Archive },
  { id: 'Reports', label: 'Reports', icon: BarChart3 },
  { id: 'Settings', label: 'Settings', icon: Settings },
  { id: 'My Profile', label: 'My Profile', employeeLabel: 'My Profile', icon: UserCheck, section: 'ACCOUNT' },
]

export function getVisibleNavigationForUser(user) {
  const isAdmin = user?.role === 'admin'
  return PORTAL_NAVIGATION
    .filter((item) => isAdmin || !ADMIN_ONLY_PAGES.has(item.id))
    .map((item) => ({
      ...item,
      displayLabel: isAdmin ? item.label : (item.employeeLabel || item.label),
    }))
}

export async function verifyOrClearWorkspaceSession({ fetchMe, supabaseClient }) {
  try {
    const meRes = await fetchMe()
    return { ok: true, user: meRes?.user || null }
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) {
      if (supabaseClient?.auth?.signOut) {
        await supabaseClient.auth.signOut().catch(() => { })
      }
      return {
        ok: false,
        rejected: true,
        error: err?.message || 'Your account is inactive or no longer authorized.',
      }
    }
    throw err
  }
}

export default function App() {
  const [session, setSession] = useState(null)
  const [authReady, setAuthReady] = useState(!isFrontendSupabaseConfigured)
  const [currentUser, setCurrentUser] = useState(null)
  const [verifyingLogin, setVerifyingLogin] = useState(false)
  const [rejectedAuthError, setRejectedAuthError] = useState('')
  const [setupTokenParam, setSetupTokenParam] = useState('')

  const [page, setPage] = useState('Dashboard')
  const [settingsTab, setSettingsTab] = useState('General')
  const [companyMailSection, setCompanyMailSection] = useState('mailbox')
  const [companyMailSectionNonce, setCompanyMailSectionNonce] = useState(0)
  const [selectedMailItemId, setSelectedMailItemId] = useState(null)
  const [quickComposeNonce, setQuickComposeNonce] = useState(0)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [mobileNav, setMobileNav] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [portalNow, setPortalNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setPortalNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const [dashboardData, setDashboardData] = useState(null)
  const [users, setUsers] = useState([])
  const [clients, setClients] = useState([])
  const [leads, setLeads] = useState([])
  const [projects, setProjects] = useState([])
  const [projectUpdates, setProjectUpdates] = useState([])
  const [communications, setCommunications] = useState([])
  const [followUps, setFollowUps] = useState([])
  const [conversations, setConversations] = useState([])
  const [gmailStatus, setGmailStatus] = useState(null)
  const [gmailCallbackNotice, setGmailCallbackNotice] = useState(null)
  const [mailOverview, setMailOverview] = useState(null)
  const [recentCompanyEmails, setRecentCompanyEmails] = useState([])
  const [adminMailboxes, setAdminMailboxes] = useState([])
  const [activityLogs, setActivityLogs] = useState([])
  const [loadingData, setLoadingData] = useState(false)
  const [workspaceError, setWorkspaceError] = useState('')
  const lastVerifiedTokenRef = useRef(null)
  const currentUserRef = useRef(null)
  currentUserRef.current = currentUser

  const notify = useCallback((text) => {
    setNotice(text)
    window.setTimeout(() => setNotice(''), 3200)
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    document.title = currentUser
      ? `${page} — TEJASKP AI SOFTWARE`
      : 'TEJASKP AI SOFTWARE — Company Portal'
  }, [page, currentUser])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const gmailParam = params.get('gmail')
    const gmailReason = params.get('gmail_reason')
    const urlSetupToken = params.get('setup_token')
    const parsedNotice = getGmailCallbackNotice({ gmail: gmailParam, reason: gmailReason })
    if (parsedNotice) {
      setGmailCallbackNotice(parsedNotice)
      notify(parsedNotice.text)
    }
    if (urlSetupToken) {
      setSetupTokenParam(urlSetupToken)
    }
    if (gmailParam || gmailReason || urlSetupToken) {
      params.delete('gmail')
      params.delete('gmail_reason')
      params.delete('setup_token')
      const remaining = params.toString()
      const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash || ''}`
      window.history.replaceState({}, document.title, cleanUrl)
    }
  }, [notify])

  useEffect(() => {
    setUnauthorizedHandler((msg) => {
      if (supabase?.auth?.signOut) {
        supabase.auth.signOut().catch(() => {})
      }
      lastVerifiedTokenRef.current = null
      setSession(null)
      setCurrentUser(null)
      setRejectedAuthError(msg || 'Your session expired. Please sign in again.')
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  useEffect(() => {
    if (!isFrontendSupabaseConfigured || !supabase) {
      setAuthReady(true)
      return
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data?.session || null)
      setAuthReady(true)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      if (!nextSession) {
        lastVerifiedTokenRef.current = null
        setCurrentUser(null)
      }
    })
    return () => listener?.subscription?.unsubscribe()
  }, [])

  const accessToken = session?.access_token || null

  const loadWorkspaceData = useCallback(async () => {
    if (!accessToken || verifyingLogin) return
    setLoadingData(true)
    setWorkspaceError('')
    try {
      let verifiedUser = currentUserRef.current
      if (lastVerifiedTokenRef.current !== accessToken || !verifiedUser) {
        const check = await verifyOrClearWorkspaceSession({
          fetchMe: () => api.me(),
          supabaseClient: supabase,
        })
        if (!check.ok) {
          lastVerifiedTokenRef.current = null
          setSession(null)
          setCurrentUser(null)
          setRejectedAuthError(check.error)
          return
        }
        verifiedUser = check.user
        lastVerifiedTokenRef.current = accessToken
        setRejectedAuthError('')
        setCurrentUser(verifiedUser)
      }

      const effectiveUser = verifiedUser || currentUserRef.current
      if (effectiveUser?.must_change_password) {
        return { ok: true, requiresPasswordChange: true }
      }

      const isUserAdmin = effectiveUser?.role === 'admin'
      const [
        usersRes, dashRes, clientsRes, leadsRes, projectsRes, updatesRes,
        commsRes, fuRes, convsRes, gRes, mailRes, activityRes, adminMailRes,
      ] = await Promise.all([
        api.getUsers(),
        api.getDashboardReport(),
        api.getClients(),
        api.getLeads(),
        api.getProjects(),
        api.getProjectUpdates(),
        api.getCommunications(),
        api.getFollowUps(),
        isUserAdmin
          ? api.getConversations()
          : Promise.resolve({ conversations: [] }),
        isUserAdmin
          ? api.getGmailStatus().catch((statusErr) => ({
            status: 'Unavailable',
            _fetchError: statusErr?.message || 'Unable to verify Gmail connection status.',
          }))
          : Promise.resolve(null),
        api.getMailOverview().catch(() => null),
        isUserAdmin
          ? api.getActivityLogs().catch(() => ({ activity_logs: [] }))
          : Promise.resolve({ activity_logs: [] }),
        isUserAdmin
          ? api.getAdminMailOverview().catch(() => null)
          : Promise.resolve(null),
      ])
      setUsers(usersRes.users || [])
      setDashboardData(dashRes)
      setClients(clientsRes.clients || [])
      setLeads(leadsRes.leads || [])
      setProjects(projectsRes.projects || [])
      setProjectUpdates(updatesRes.updates || [])
      setCommunications(commsRes.communications || [])
      setFollowUps(fuRes.follow_ups || [])
      setConversations(convsRes.conversations || [])
      setGmailStatus(gRes)
      setMailOverview(mailRes)
      setAdminMailboxes(adminMailRes?.mailboxes || [])
      setActivityLogs(activityRes?.activity_logs || [])

      if (mailRes?.mailbox?.status === 'active') {
        const inboxRes = await api.getMailMessages({ folder: 'Inbox', limit: 100 }).catch(() => ({ items: [] }))
        setRecentCompanyEmails(inboxRes?.items || [])
      } else {
        setRecentCompanyEmails([])
      }
      return { ok: true }
    } catch (err) {
      if (err?.code === 'PASSWORD_CHANGE_REQUIRED') {
        setCurrentUser((prev) => (prev ? { ...prev, must_change_password: true } : prev))
        return { ok: false, requiresPasswordChange: true }
      }
      if (err?.status === 401 || err?.status === 403) {
        if (supabase?.auth?.signOut) {
          supabase.auth.signOut().catch(() => { })
        }
        lastVerifiedTokenRef.current = null
        setSession(null)
        setCurrentUser(null)
        setRejectedAuthError(err.message || 'Your session expired. Please sign in again.')
        return { ok: false, rejected: true, error: err.message }
      }
      const msg = err.message || 'Failed to load workspace data'
      setWorkspaceError(msg)
      notify(msg)
      return { ok: false, error: msg }
    } finally {
      setLoadingData(false)
    }
  }, [accessToken, verifyingLogin, notify])

  useEffect(() => {
    if (accessToken && !verifyingLogin) {
      loadWorkspaceData()
    }
  }, [accessToken, verifyingLogin, loadWorkspaceData])

  const openPage = (next) => {
    const activeRole = (currentUser || currentUserRef.current)?.role
    if (activeRole !== 'admin' && ADMIN_ONLY_PAGES.has(next)) {
      notify('Administrator access required.')
      setPage('Dashboard')
      setMobileNav(false)
      return
    }
    setPage(next)
    if (next !== 'Company Mail') setSelectedMailItemId(null)
    if (next === 'Company Mail') setCompanyMailSection('mailbox')
    setQuery('')
    setMobileNav(false)
  }

  const openMailServerManager = () => {
    if ((currentUser || currentUserRef.current)?.role !== 'admin') {
      notify('Administrator access required.')
      return
    }
    setCompanyMailSection('admin')
    setCompanyMailSectionNonce((n) => n + 1)
    setSelectedMailItemId(null)
    setPage('Company Mail')
    setQuery('')
    setMobileNav(false)
  }

  const openQuickCompose = () => {
    setPage('Company Mail')
    setSelectedMailItemId(null)
    setMobileNav(false)
    setQuickComposeNonce((n) => n + 1)
  }

  const openMailItemFromDashboard = (email) => {
    if (email?.targetPage === 'Company Mail' && email?.id) {
      setSelectedMailItemId(email.id)
      openPage('Company Mail')
      return
    }
    openPage(email?.targetPage || 'Email inbox')
  }

  const openGmailSettings = () => {
    if (currentUser?.role !== 'admin') {
      notify('Administrator access required.')
      return
    }
    setSettingsTab('Email integration')
    openPage('Settings')
  }

  const handleLogout = async () => {
    if (supabase) await supabase.auth.signOut()
    lastVerifiedTokenRef.current = null
    setSession(null)
    setCurrentUser(null)
    setPage('Dashboard')
    notify('Signed out')
  }

  const handleCompleteFollowUp = async (followUpId) => {
    try {
      await api.updateFollowUp(followUpId, { status: 'Completed' })
      notify('Follow-up marked completed')
      await loadWorkspaceData()
    } catch (err) {
      notify(err.message)
    }
  }

  if (!authReady) {
    return <div className="auth-shell"><div className="auth-card">Loading TEJASKP AI SOFTWARE Portal...</div></div>
  }

  if (setupTokenParam) {
    return (
      <FirstLoginPasswordSetup
        setupToken={setupTokenParam}
        onCompleted={async () => {
          setSetupTokenParam('')
          if (supabase) await supabase.auth.signOut().catch(() => { })
          lastVerifiedTokenRef.current = null
          setSession(null)
          setCurrentUser(null)
          notify('Password setup completed. Sign in with your Portal ID and new password.')
        }}
        onCancelToLogin={() => setSetupTokenParam('')}
      />
    )
  }

  if (!isFrontendSupabaseConfigured || !session || verifyingLogin) {
    return (
      <AuthGate
        initialError={rejectedAuthError}
        onBeforeLogin={() => {
          lastVerifiedTokenRef.current = null
          setRejectedAuthError('')
          setVerifyingLogin(true)
        }}
        onLoginRejected={() => {
          lastVerifiedTokenRef.current = null
          setVerifyingLogin(false)
          setCurrentUser(null)
        }}
        onAuthenticated={(nextSession, verifiedUser) => {
          if (nextSession?.access_token) lastVerifiedTokenRef.current = nextSession.access_token
          if (verifiedUser) setCurrentUser(verifiedUser)
          setRejectedAuthError('')
          setVerifyingLogin(false)
          setPage('Dashboard')
        }}
      />
    )
  }

  if (!currentUser) {
    return <div className="auth-shell"><div className="auth-card">Verifying workspace permissions...</div></div>
  }

  if (currentUser.must_change_password) {
    return (
      <FirstLoginPasswordSetup
        currentUser={currentUser}
        onCompleted={async (res) => {
          setCurrentUser((prev) => ({
            ...prev,
            ...(res?.user || {}),
            must_change_password: false,
          }))
          notify('Password updated. Welcome to TEJASKP AI SOFTWARE.')
          await loadWorkspaceData()
        }}
        onCancelToLogin={handleLogout}
      />
    )
  }

  const isAdmin = currentUser?.role === 'admin'
  const visibleNavigation = getVisibleNavigationForUser(currentUser)
  const activeNavItem = visibleNavigation.find((item) => item.id === page) || null
  const pageTitle = activeNavItem?.displayLabel || page
  const overdueCount = followUps.filter((f) => f.status === 'Pending' && f.due_date < new Date().toISOString().slice(0, 10)).length
  const initials = currentUser?.avatar_initials || (currentUser?.full_name || 'U').slice(0, 2).toUpperCase()
  const sidebarCompanyEmail = mailOverview?.mailbox?.email_address || currentUser?.email || session.user.email

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {mobileNav && <button type="button" className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand-row">
          <a className="brand" href="#" onClick={(e) => { e.preventDefault(); openPage('Dashboard') }}>
            <div className="workspace-icon workspace-icon-brand">
              <img src={brandLogo} alt="TEJASKP AI SOFTWARE logo" className="brand-logo-img" />
            </div>
            <div className="brand-stack">
              <span className="brand-name">TEJASKP AI SOFTWARE</span>
              <span className="brand-sub">Company Portal</span>
            </div>
          </a>
        </div>

        <button
          type="button"
          className="sidebar-cta-btn"
          title={sidebarCollapsed ? 'Compose' : undefined}
          onClick={openQuickCompose}
        >
          <PenSquare size={15} />
          <span>Compose</span>
        </button>

        <nav className="side-nav">
          {visibleNavigation.map((item) => {
            let badge = null
            if (item.id === 'Employees') badge = String(users.length)
            if (item.id === 'Leads') badge = String(leads.length || clients.length)
            if (item.id === 'Projects') badge = String(projects.length)
            if (item.id === 'Follow-ups' && overdueCount > 0) badge = `${overdueCount}!`
            const sectionLabel = item.section || (!isAdmin && item.id === 'Leads' ? 'WORKSPACE' : null)

            return (
              <div key={item.id}>
                {sectionLabel && <div className="nav-section">{sectionLabel}</div>}
                <button
                  type="button"
                  className={`nav-item ${page === item.id ? 'nav-active' : ''}`}
                  title={sidebarCollapsed ? item.displayLabel : undefined}
                  onClick={() => openPage(item.id)}
                >
                  <item.icon size={16} strokeWidth={1.75} />
                  <span>{item.displayLabel}</span>
                  {badge && <span className="nav-badge">{badge}</span>}
                </button>
              </div>
            )
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="user-profile">
            <div className="avatar avatar-navy">{initials}</div>
            <div className="profile-copy">
              <strong>{currentUser?.full_name || session.user.email}</strong>
              <span>{sidebarCompanyEmail}</span>
            </div>
            <button
              type="button"
              className="icon-button sidebar-logout-btn"
              aria-label="Sign out"
              title="Sign out"
              onClick={handleLogout}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="mobile-menu icon-button" aria-label="Open menu" onClick={() => setMobileNav(true)}>
              <Menu size={18} />
            </button>
            <button
              type="button"
              className="icon-button desktop-collapse-btn"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setSidebarCollapsed((c) => !c)}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <h1 className="topbar-title">{pageTitle}</h1>
          </div>

          <div className="topbar-actions">
            {page !== 'Dashboard' && page !== 'Company Mail' && (
              <label className="global-search">
                <Search size={14} />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter records..." />
              </label>
            )}
            <span
              className="topbar-datetime"
              title="Current day, date, and local time"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 10px',
                borderRadius: 8,
                border: '1px solid #e2e8f0',
                background: '#f8fafc',
                color: '#334155',
                fontSize: 12,
                fontWeight: 500,
                whiteSpace: 'nowrap',
              }}
            >
              <CalendarDays size={14} />
              <span>{formatPortalDateTime(portalNow)}</span>
            </span>
            <button
              type="button"
              className="icon-button notification-button"
              aria-label="Notifications"
              title="Follow-up notifications"
              onClick={() => openPage('Follow-ups')}
            >
              <Bell size={17} />
              {overdueCount > 0 && <i />}
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Settings"
                  title="Settings"
                  onClick={() => openPage('Settings')}
                >
                  <Settings size={17} />
                </button>
                <button
                  type="button"
                  className="topbar-secondary-btn"
                  onClick={() => openPage('Employees')}
                >
                  <Plus size={14} /> <span>Add User</span>
                </button>
              </>
            )}
          </div>
        </header>

        <div className="content">
          {page === 'Dashboard' && (
            <DashboardView
              data={dashboardData}
              user={currentUser}
              users={users}
              clients={clients}
              projects={projects}
              followUps={followUps}
              communications={communications}
              mailOverview={mailOverview}
              adminMailboxes={adminMailboxes}
              recentCompanyEmails={recentCompanyEmails}
              activityLogs={activityLogs}
              gmailStatus={gmailStatus}
              loading={loadingData}
              error={workspaceError}
              onRetry={loadWorkspaceData}
              onCompleteFollowUp={handleCompleteFollowUp}
              onOpenPage={openPage}
              onOpenMailManager={openMailServerManager}
              onOpenMailItem={openMailItemFromDashboard}
              onQuickCompose={openQuickCompose}
              onDateFilterChange={(range) => {
                api.getDashboardReport(range)
                  .then((res) => setDashboardData(res))
                  .catch((err) => notify(err.message))
              }}
            />
          )}
          {page === 'Company Mail' && (
            <CompanyMailPage
              currentUser={currentUser}
              initialSection={companyMailSection}
              sectionNonce={companyMailSectionNonce}
              initialSelectedItemId={selectedMailItemId}
              quickComposeNonce={quickComposeNonce}
              notify={notify}
            />
          )}
          {page === 'Email inbox' && isAdmin && (
            <InboxPage
              clients={clients}
              projects={projects}
              currentUser={currentUser}
              gmailStatus={gmailStatus}
              query={query}
              onOpenSettings={openGmailSettings}
              notify={notify}
            />
          )}
          {page === 'Conversations' && isAdmin && (
            <ConversationsPage
              projects={projects}
              currentUser={currentUser}
              query={query}
              notify={notify}
            />
          )}
          {page === 'Employees' && isAdmin && (
            <EmployeesPage
              users={users}
              projects={projects}
              mailboxes={adminMailboxes}
              ownMailbox={mailOverview?.mailbox}
              ownMailboxStorage={mailOverview?.storage || null}
              currentUser={currentUser}
              query={query}
              onRefresh={loadWorkspaceData}
              onOpenCompanyMail={() => openPage('Company Mail')}
              onOpenEmployeeProjects={(emp) => {
                setPage('Projects')
                setQuery(emp.full_name || '')
                setMobileNav(false)
              }}
              notify={notify}
            />
          )}
          {page === 'Leads' && (
            <LeadsPage
              leads={leads}
              clients={clients}
              users={users}
              currentUser={currentUser}
              query={query}
              onRefresh={loadWorkspaceData}
              onLeadSaved={(savedRecord) => {
                if (savedRecord?.id) {
                  if (savedRecord.client_code || !savedRecord.lead_code) {
                    setClients((prev) => [savedRecord, ...prev.filter((c) => c.id !== savedRecord.id)])
                  } else {
                    setLeads((prev) => [savedRecord, ...prev.filter((l) => l.id !== savedRecord.id)])
                  }
                }
              }}
              notify={notify}
            />
          )}
          {page === 'Projects' && (
            <ProjectsPage
              projects={projects}
              clients={clients}
              users={users}
              conversations={conversations}
              currentUser={currentUser}
              query={query}
              onRefresh={loadWorkspaceData}
              notify={notify}
            />
          )}
          {page === 'Project updates' && <UpdatesPage updates={projectUpdates} />}
          {page === 'Communications' && (
            <CommunicationsPage
              communications={communications}
              clients={clients}
              projects={projects}
              users={users}
              currentUser={currentUser}
              query={query}
              onRefresh={loadWorkspaceData}
              notify={notify}
            />
          )}
          {page === 'Follow-ups' && (
            <FollowUpsPage
              followUps={followUps}
              clients={clients}
              projects={projects}
              users={users}
              currentUser={currentUser}
              query={query}
              onRefresh={loadWorkspaceData}
              notify={notify}
            />
          )}
          {page === 'Monthly archives' && isAdmin && (
            <ArchivesPage clients={clients} projects={projects} users={users} notify={notify} />
          )}
          {page === 'Reports' && isAdmin && <ReportsPage notify={notify} />}
          {page === 'Settings' && isAdmin && (
            <SettingsPage
              currentUser={currentUser}
              users={users}
              clients={clients}
              projects={projects}
              mailOverview={mailOverview}
              adminMailboxes={adminMailboxes}
              gmailStatus={gmailStatus}
              gmailCallbackNotice={gmailCallbackNotice}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              onRefreshUsers={loadWorkspaceData}
              onRefreshGmail={loadWorkspaceData}
              onOpenPage={openPage}
              onOpenMailManager={openMailServerManager}
              onProfileUpdated={(updatedProfile) => {
                if (updatedProfile) {
                  setCurrentUser((prev) => ({ ...prev, ...updatedProfile }))
                }
              }}
              notify={notify}
            />
          )}
          {page === 'My Profile' && (
            <ProfileSettingsView
              currentUser={currentUser}
              mailOverview={mailOverview}
              onProfileUpdated={(updatedProfile) => {
                if (updatedProfile) {
                  setCurrentUser((prev) => ({ ...prev, ...updatedProfile }))
                }
              }}
              notify={notify}
            />
          )}
        </div>
      </main>

      {notice && <div className="toast"><Check size={16} />{notice}</div>}
    </div>
  )
}
