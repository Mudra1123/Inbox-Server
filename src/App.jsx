import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity, Archive, ArrowUpRight, BarChart3, Bell, BellRing, BriefcaseBusiness,
  CalendarDays, Check, ChevronDown, ChevronRight, CircleHelp, Inbox, LayoutDashboard,
  LogOut, Mail, Menu, MessageSquare, Search, Settings, ShieldCheck, UserPlus, Users,
} from 'lucide-react'
import { isFrontendSupabaseConfigured, supabase } from './lib/supabase'
import { api } from './lib/api'
import { AuthGate } from './components/AuthGate'
import { getGmailCallbackNotice, getGmailStatusSummary } from './components/GmailIntegrationPanel'
import { DashboardView } from './components/DashboardView'
import { ClientsPage } from './components/ClientViews'
import { LeadsPage } from './components/LeadsView'
import { ProjectsPage, UpdatesPage } from './components/ProjectsView'
import { CommunicationsPage, FollowUpsPage } from './components/CommunicationsAndFollowUpsView'
import { ArchivesPage, ReportsPage } from './components/ArchivesAndReportsView'
import { ConversationsPage, InboxPage, SettingsPage } from './components/InboxAndSettingsView'

const navigation = [
  { label: 'Dashboard', icon: LayoutDashboard, section: 'WORKSPACE' },
  { label: 'Email inbox', icon: Inbox },
  { label: 'Conversations', icon: Mail },
  { label: 'Clients', icon: Users, section: 'CRM & DELIVERY' },
  { label: 'Leads', icon: UserPlus },
  { label: 'Projects', icon: BriefcaseBusiness },
  { label: 'Project updates', icon: Activity },
  { label: 'Communications', icon: MessageSquare },
  { label: 'Follow-ups', icon: BellRing },
  { label: 'Monthly archives', icon: Archive, section: 'INSIGHTS' },
  { label: 'Reports', icon: BarChart3 },
  { label: 'Settings', icon: Settings, section: 'PREFERENCES' },
]

export async function verifyOrClearWorkspaceSession({ fetchMe, supabaseClient }) {
  try {
    const meRes = await fetchMe()
    return { ok: true, user: meRes?.user || null }
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) {
      if (supabaseClient?.auth?.signOut) {
        await supabaseClient.auth.signOut().catch(() => {})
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

  const [page, setPage] = useState('Dashboard')
  const [settingsTab, setSettingsTab] = useState('General')
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [mobileNav, setMobileNav] = useState(false)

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
  const [loadingData, setLoadingData] = useState(false)
  const lastVerifiedTokenRef = useRef(null)
  const currentUserRef = useRef(null)
  currentUserRef.current = currentUser

  const notify = useCallback((text) => {
    setNotice(text)
    window.setTimeout(() => setNotice(''), 3200)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const gmailParam = params.get('gmail')
    const gmailReason = params.get('gmail_reason')
    const parsedNotice = getGmailCallbackNotice({ gmail: gmailParam, reason: gmailReason })
    if (parsedNotice) {
      setGmailCallbackNotice(parsedNotice)
      notify(parsedNotice.text)
    }
    if (gmailParam || gmailReason) {
      params.delete('gmail')
      params.delete('gmail_reason')
      const remaining = params.toString()
      const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash || ''}`
      window.history.replaceState({}, document.title, cleanUrl)
    }
  }, [notify])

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

      const [usersRes, dashRes, clientsRes, leadsRes, projectsRes, updatesRes, commsRes, fuRes, convsRes, gRes] =
        await Promise.all([
          api.getUsers(),
          api.getDashboardReport(),
          api.getClients(),
          api.getLeads(),
          api.getProjects(),
          api.getProjectUpdates(),
          api.getCommunications(),
          api.getFollowUps(),
          api.getConversations(),
          api.getGmailStatus().catch((statusErr) => ({
            status: 'Unavailable',
            _fetchError: statusErr?.message || 'Unable to verify Gmail connection status.',
          })),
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
    } catch (err) {
      notify(err.message || 'Failed to load workspace data')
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
    setPage(next)
    setQuery('')
    setMobileNav(false)
  }

  const openGmailSettings = () => {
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
    return <div className="auth-shell"><div className="auth-card">Loading Northstar CRM...</div></div>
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

  const overdueCount = followUps.filter((f) => f.status === 'Pending' && f.due_date < new Date().toISOString().slice(0, 10)).length
  const initials = currentUser?.avatar_initials || (currentUser?.full_name || 'U').slice(0, 2).toUpperCase()
  const sidebarGmailSummary = getGmailStatusSummary(gmailStatus)

  return (
    <div className="app-shell">
      {mobileNav && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <a className="brand" href="#" onClick={(e) => { e.preventDefault(); openPage('Dashboard') }}>
          <div className="brand-mark"><span /></div>
          <span className="brand-name">northstar<span className="brand-dot">.</span></span>
        </a>

        <div className="workspace-switch">
          <div className="workspace-icon">N</div>
          <div className="workspace-copy">
            <strong>Northstar Studio</strong>
            <span>Canadian CRM · Phase 2</span>
          </div>
          <ChevronDown size={15} />
        </div>

        <nav className="side-nav">
          {navigation.map((item) => {
            let badge = null
            if (item.label === 'Clients') badge = String(clients.length)
            if (item.label === 'Leads') badge = String(leads.length)
            if (item.label === 'Projects') badge = String(projects.length)
            if (item.label === 'Follow-ups' && overdueCount > 0) badge = `${overdueCount}!`

            return (
              <div key={item.label}>
                {item.section && <div className="nav-section">{item.section}</div>}
                <button
                  className={`nav-item ${page === item.label ? 'nav-active' : ''}`}
                  onClick={() => openPage(item.label)}
                >
                  <item.icon size={18} strokeWidth={1.8} />
                  <span>{item.label}</span>
                  {badge && <span className="nav-badge">{badge}</span>}
                </button>
              </div>
            )
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="gmail-card">
            <div className="gmail-status"><span className="status-dot" /> {sidebarGmailSummary.sidebarTitle}</div>
            <p>{sidebarGmailSummary.sidebarMessage}</p>
            <button onClick={openGmailSettings}>{sidebarGmailSummary.sidebarAction} <ArrowUpRight size={13} /></button>
          </div>

          <button className="help-link" onClick={handleLogout}>
            <LogOut size={16} /> Sign out
          </button>

          <div className="user-profile">
            <div className="avatar avatar-navy">{initials}</div>
            <div className="profile-copy">
              <strong>{currentUser?.full_name || session.user.email}</strong>
              <span>Workspace Member · Verified</span>
            </div>
            <CircleHelp size={16} />
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="mobile-menu icon-button" aria-label="Open menu" onClick={() => setMobileNav(true)}>
            <Menu size={20} />
          </button>
          <div className="breadcrumb">
            <span>Workspace</span>
            <ChevronRight size={14} />
            <strong>{page}</strong>
          </div>
          <div className="topbar-actions">
            <label className="global-search">
              <Search size={16} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search clients, projects, leads..." />
              <kbd>⌘ K</kbd>
            </label>
            <div className="top-date">
              <CalendarDays size={15} />
              <span>{new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date())}</span>
            </div>
            <button
              className="icon-button notification-button"
              aria-label="Follow-up reminders"
              onClick={() => openPage('Follow-ups')}
            >
              <Bell size={18} />
              {overdueCount > 0 && <i />}
            </button>
            <button className="top-avatar" aria-label="User profile" onClick={() => openPage('Settings')}>
              {initials}
            </button>
          </div>
        </header>

        <div className="content">
          <div className="demo-banner">
            <div>
              <ShieldCheck size={16} />
              <strong>SUPABASE LIVE · PHASE 2</strong>
              <span>
                Connected to PostgreSQL, Auth, and Storage. Seeded sample records are labeled <code>DEMO</code>.
              </span>
            </div>
            <button onClick={() => loadWorkspaceData()}>
              {loadingData ? 'Refreshing...' : 'Refresh data'} <ArrowUpRight size={13} />
            </button>
          </div>

          {page === 'Dashboard' && (
            <DashboardView
              data={dashboardData}
              user={currentUser}
              gmailStatus={gmailStatus}
              gmailCallbackNotice={gmailCallbackNotice}
              loading={loadingData}
              onOpenPage={openPage}
              onNewProject={() => openPage('Projects')}
              onCompleteFollowUp={handleCompleteFollowUp}
              onRefreshGmail={loadWorkspaceData}
              notify={notify}
            />
          )}
          {page === 'Email inbox' && (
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
          {page === 'Conversations' && (
            <ConversationsPage
              projects={projects}
              currentUser={currentUser}
              query={query}
              notify={notify}
            />
          )}
          {page === 'Clients' && (
            <ClientsPage
              clients={clients}
              users={users}
              currentUser={currentUser}
              query={query}
              onRefresh={loadWorkspaceData}
              notify={notify}
              onOpenCommunications={() => openPage('Communications')}
            />
          )}
          {page === 'Leads' && (
            <LeadsPage
              leads={leads}
              users={users}
              currentUser={currentUser}
              query={query}
              onRefresh={loadWorkspaceData}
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
              query={query}
              onRefresh={loadWorkspaceData}
              notify={notify}
            />
          )}
          {page === 'Monthly archives' && (
            <ArchivesPage clients={clients} projects={projects} users={users} notify={notify} />
          )}
          {page === 'Reports' && <ReportsPage notify={notify} />}
          {page === 'Settings' && (
            <SettingsPage
              currentUser={currentUser}
              users={users}
              clients={clients}
              gmailStatus={gmailStatus}
              gmailCallbackNotice={gmailCallbackNotice}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              onRefreshUsers={loadWorkspaceData}
              onRefreshGmail={loadWorkspaceData}
              notify={notify}
            />
          )}
        </div>
      </main>

      {notice && <div className="toast"><Check size={16} />{notice}</div>}
    </div>
  )
}
