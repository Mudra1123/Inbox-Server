import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ClientPortalView } from '../src/components/ClientPortalView.jsx'
import { CompanyMailPage } from '../src/components/CompanyMailPage.jsx'
import { DashboardView } from '../src/components/DashboardView.jsx'
import { EmployeesPage } from '../src/components/EmployeesView.jsx'
import { SettingsPage } from '../src/components/InboxAndSettingsView.jsx'
import { MailComposeModal } from '../src/components/mail/MailComposeModal.jsx'
import { MailMessageDetail } from '../src/components/mail/MailMessageDetail.jsx'
import { MailMessageList } from '../src/components/mail/MailMessageList.jsx'
import { MailSidebar } from '../src/components/mail/MailSidebar.jsx'
import { MailToolbar } from '../src/components/mail/MailToolbar.jsx'
import {
  formatPortalDate,
  formatPortalDateTime,
  formatPortalSmartDate,
  matchesDateRange,
} from '../src/utils/dateFormat.js'
import {
  appendDigitalSignatureToBody,
  buildCompanyEmailFromLocalPart,
  buildComposerDigitalSignature,
  buildSandboxedEmailDocument,
  extractCompanyEmailLocalPart,
  formatMailBytes,
  formatMailDate,
  formatMailDateTime,
  sanitizeCompanyEmailLocalPartInput,
  sanitizeEmailBodyHtml,
  splitBodyAndDigitalSignature,
  stripTrailingDigitalSignature,
  validateInternalRecipientEmail,
} from '../src/components/mail/mailUtils.js'

describe('Phase C: Internal Company Mail UI Components & Safety Helpers', () => {
  it('validates @tejaskpai.com recipients only and formats mailbox byte sizes', () => {
    expect(validateInternalRecipientEmail('mudra@tejaskpai.com')).toEqual({
      valid: true,
      email: 'mudra@tejaskpai.com',
    })
    expect(validateInternalRecipientEmail('external@gmail.com').valid).toBe(false)
    expect(validateInternalRecipientEmail('external@outlook.com').valid).toBe(false)
    expect(validateInternalRecipientEmail('not-an-email').valid).toBe(false)

    expect(extractCompanyEmailLocalPart('Liam.Anderson@tejaskpai.com')).toBe('liam.anderson')
    expect(extractCompanyEmailLocalPart('personal@gmail.com')).toBe('')
    expect(sanitizeCompanyEmailLocalPartInput('  Liam.Anderson@tejaskpai.com ')).toBe('liam.anderson')
    expect(buildCompanyEmailFromLocalPart('liam.anderson')).toEqual({
      valid: true,
      email: 'liam.anderson@tejaskpai.com',
    })
    expect(buildCompanyEmailFromLocalPart('liam@gmail.com').valid).toBe(false)
    expect(formatMailBytes(5 * 1024 * 1024 * 1024)).toBe('5.00 GB')
    expect(formatMailBytes(0)).toBe('0 B')
  })

  it('sanitizes HTML safely without raw script/event injection and renders sandboxed iframe in MailMessageDetail', () => {
    const clean = sanitizeEmailBodyHtml('<p onclick="x()">Hello</p><script>alert(1)</script>')
    expect(clean).not.toContain('<script>')
    const doc = buildSandboxedEmailDocument('<p>Safe body</p><img src=x onerror=alert(1)>')
    expect(doc).toContain('Safe body')

    const htmlMarkup = renderToStaticMarkup(
      React.createElement(MailMessageDetail, {
        detail: {
          item: {
            id: 'item-1',
            folder: 'Inbox',
            recipient_role: 'to',
            is_unread: false,
            is_starred: false,
            is_archived: false,
            message: {
              id: 'msg-1',
              subject: 'Quarterly Sync',
              from_name: 'Mentor',
              from_email: 'mentor@tejaskpai.com',
              to_emails: ['mudra@tejaskpai.com'],
              cc_emails: [],
              body_text: 'Fallback text',
              body_html: '<p>Formatted update</p>',
              attachments: [
                { id: 'att-1', file_name: 'agenda.pdf', size_bytes: 2048 },
              ],
            },
          },
          thread: [],
          deliveries: [],
        },
        loading: false,
        error: '',
        busy: false,
        onBack: () => {},
        onReply: () => {},
        onForward: () => {},
        onEditDraft: () => {},
        onToggleStar: () => {},
        onToggleUnread: () => {},
        onToggleArchive: () => {},
        onMoveToTrash: () => {},
        onRestore: () => {},
        onPermanentDelete: () => {},
        onDownloadAttachment: () => {},
      })
    )

    expect(htmlMarkup).toContain('Quarterly Sync')
    expect(htmlMarkup).toContain('<iframe')
    expect(htmlMarkup).toContain('sandbox=""')
    expect(htmlMarkup).toContain('agenda.pdf')
    expect(htmlMarkup).not.toContain('BCC (visible only to you)')
  })

  it('renders sidebar, toolbar, message list, and role-gated Mail Server Manager navigation cleanly', () => {
    const sidebarHtml = renderToStaticMarkup(
      React.createElement(MailSidebar, {
        mailbox: {
          email_address: 'mudra@tejaskpai.com',
          display_name: 'Mudra Patel',
          status: 'active',
          quota_bytes: 5368709120,
        },
        storage: { used_bytes: 1048576, quota_bytes: 5368709120, percent_used: 0.02 },
        counts: { InboxUnread: 2, Drafts: 1, Trash: 0 },
        activeView: 'Inbox',
        onSelectView: () => {},
        onCompose: () => {},
      })
    )
    expect(sidebarHtml).toContain('mudra@tejaskpai.com')
    expect(sidebarHtml).toContain('Compose Email')
    expect(sidebarHtml).toContain('1.00 MB of 5.00 GB used')

    const toolbarHtml = renderToStaticMarkup(
      React.createElement(MailToolbar, {
        title: 'Inbox',
        search: '',
        onSearchChange: () => {},
        unreadOnly: false,
        onToggleUnreadOnly: () => {},
        onRefresh: () => {},
        loading: false,
        page: 1,
        limit: 25,
        total: 1,
        itemCount: 1,
        onPageChange: () => {},
      })
    )
    expect(toolbarHtml).toContain('1–1 of 1')

    const listHtml = renderToStaticMarkup(
      React.createElement(MailMessageList, {
        items: [],
        selectedItemId: null,
        loading: false,
        error: '',
        activeView: 'Inbox',
        search: '',
        onSelectItem: () => {},
        onToggleStar: () => {},
        onRetry: () => {},
      })
    )
    expect(listHtml).toContain('Your inbox is clear')

    const empPage = renderToStaticMarkup(
      React.createElement(CompanyMailPage, {
        currentUser: { id: 'u1', role: 'employee', full_name: 'Mudra Patel' },
        notify: () => {},
      })
    )
    expect(empPage).toContain('Company Mail')
    expect(empPage).toContain('Compose Email')
    expect(empPage).not.toContain('Mail Server Manager')

    const adminPage = renderToStaticMarkup(
      React.createElement(CompanyMailPage, {
        currentUser: { id: 'u0', role: 'admin', full_name: 'Company Admin' },
        notify: () => {},
      })
    )
    expect(adminPage).toContain('Mail Server Manager')
    expect(adminPage).toContain('Compose Email')

    const adminManagerTab = renderToStaticMarkup(
      React.createElement(CompanyMailPage, {
        currentUser: { id: 'u0', role: 'admin', full_name: 'Company Admin' },
        initialSection: 'admin',
        notify: () => {},
      })
    )
    expect(adminManagerTab).toContain('Mail Server Manager')
    expect(adminManagerTab).toContain('Compose Email')

    const appSrc = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8')
    expect(appSrc).toContain("label: 'Company Mail'")
    expect(appSrc).toContain('CompanyMailPage')
    expect(appSrc).toContain("label: 'Email inbox'")
    expect(appSrc).toContain("label: 'Employees'")
    expect(appSrc).not.toContain("label: 'Clients'")
  })

  it('shows Compose Email access and renders complete compose form for both Admin and Employee mailboxes', () => {
    for (const [role, email, displayName] of [
      ['admin', 'mentor@tejaskpai.com', 'Company Admin'],
      ['employee', 'mudra@tejaskpai.com', 'Mudra Patel'],
    ]) {
      const sidebar = renderToStaticMarkup(
        React.createElement(MailSidebar, {
          mailbox: {
            email_address: email,
            display_name: displayName,
            status: 'active',
            quota_bytes: 5368709120,
          },
          storage: { used_bytes: 0, quota_bytes: 5368709120, percent_used: 0 },
          counts: { InboxUnread: 1, Drafts: 1, Trash: 0 },
          activeView: 'Inbox',
          onSelectView: () => {},
          onCompose: () => {},
        })
      )
      expect(sidebar).toContain('Compose Email')
      expect(sidebar).toContain(email)

      const composeHtml = renderToStaticMarkup(
        React.createElement(MailComposeModal, {
          open: true,
          mailbox: { email_address: email, display_name: displayName, status: 'active' },
          initialMode: 'new',
          onClose: () => {},
          onSent: () => {},
          onDraftChanged: () => {},
          notify: () => {},
        })
      )
      expect(composeHtml).toContain(`&lt;${email}&gt;`)
      expect(composeHtml).toContain('cmail-compose-header')
      expect(composeHtml).toContain('cmail-compose-message-scroll')
      expect(composeHtml).toContain('cmail-compose-footer')
      expect(composeHtml).toContain('Subject *')
      expect(composeHtml).toContain('Send Email')
      expect(composeHtml).toContain('Save Draft')
      expect(composeHtml).toContain('Discard')
      expect(composeHtml).toContain('Attach file')
      expect(composeHtml).toContain('CC')
      expect(composeHtml).toContain('BCC')
      expect(composeHtml).not.toContain('cmail-compose-setup')
      expect(role === 'admin' || role === 'employee').toBe(true)
    }

    const unprovisionedAdminCompose = renderToStaticMarkup(
      React.createElement(MailComposeModal, {
        open: true,
        mailbox: null,
        isAdmin: true,
        onOpenMailManager: () => {},
        onClose: () => {},
        onSent: () => {},
        onDraftChanged: () => {},
        notify: () => {},
      })
    )
    expect(unprovisionedAdminCompose).toContain('cmail-compose-modal-compact')
    expect(unprovisionedAdminCompose).toContain('cmail-compose-setup')
    expect(unprovisionedAdminCompose).toContain('An active @tejaskpai.com company mailbox must be provisioned')
    expect(unprovisionedAdminCompose).toContain('Open Mail Server Manager')
    expect(unprovisionedAdminCompose).toContain('>Close<')
    expect(unprovisionedAdminCompose).not.toContain('Subject *')
    expect(unprovisionedAdminCompose).not.toContain('Write your internal message...')
    expect(unprovisionedAdminCompose).not.toContain('Send Email')
    expect(unprovisionedAdminCompose).not.toContain('Save Draft')
    expect(unprovisionedAdminCompose).not.toContain('Attach file')

    const unprovisionedEmployeeCompose = renderToStaticMarkup(
      React.createElement(MailComposeModal, {
        open: true,
        mailbox: null,
        isAdmin: false,
        onClose: () => {},
        onSent: () => {},
        onDraftChanged: () => {},
        notify: () => {},
      })
    )
    expect(unprovisionedEmployeeCompose).toContain('cmail-compose-setup')
    expect(unprovisionedEmployeeCompose).toContain('>Close<')
    expect(unprovisionedEmployeeCompose).not.toContain('Open Mail Server Manager')
    expect(unprovisionedEmployeeCompose).not.toContain('Send Email')
    expect(unprovisionedEmployeeCompose).not.toContain('Subject *')

    const suspendedAdminCompose = renderToStaticMarkup(
      React.createElement(MailComposeModal, {
        open: true,
        mailbox: { email_address: 'admin@tejaskpai.com', display_name: 'Admin', status: 'suspended' },
        isAdmin: true,
        onOpenMailManager: () => {},
        onClose: () => {},
        onSent: () => {},
        onDraftChanged: () => {},
        notify: () => {},
      })
    )
    expect(suspendedAdminCompose).toContain('Company Mailbox Suspended')
    expect(suspendedAdminCompose).toContain('Open Mail Server Manager')
    expect(suspendedAdminCompose).not.toContain('Send Email')
    expect(suspendedAdminCompose).not.toContain('Subject *')

    const companyMailSrc = fs.readFileSync(path.resolve('src/components/CompanyMailPage.jsx'), 'utf8')
    expect(companyMailSrc).toContain('Compose Email')
    expect(companyMailSrc).not.toMatch(/isAdmin\s*&&[\s\S]{0,60}Compose Email/)
    expect(companyMailSrc).not.toMatch(/isMailboxActive\s*&&[\s\S]{0,60}Compose Email/)
  })

  it('renders Employee Management directory using real user and mailbox records without fake data', () => {
    const html = renderToStaticMarkup(
      React.createElement(EmployeesPage, {
        users: [
          {
            id: 'emp-1',
            full_name: 'Mudra Patel',
            email: 'mudra@example.com',
            job_title: 'Operations Lead',
            is_active: true,
            created_at: '2026-04-10T10:00:00Z',
          },
          {
            id: 'emp-2',
            full_name: 'Aagam Shah',
            email: 'aagam@example.com',
            job_title: 'Coordinator',
            is_active: false,
            created_at: '2026-04-12T10:00:00Z',
          },
        ],
        projects: [
          { id: 'proj-1', name: 'Onboarding Portal', status: 'Ongoing', assigned_employee_id: 'emp-1' },
        ],
        mailboxes: [
          {
            user_id: 'emp-1',
            email_address: 'mudra@tejaskpai.com',
            status: 'active',
            storage: { used_bytes: 2097152, quota_bytes: 5368709120 },
          },
        ],
        currentUser: { id: 'emp-1', full_name: 'Mudra Patel', role: 'admin', is_active: true },
        query: '',
        initialExpandedIds: ['emp-1'],
        onRefresh: () => {},
        onOpenCompanyMail: () => {},
        onOpenEmployeeProjects: () => {},
        notify: () => {},
      })
    )

    expect(html).toContain('Employees')
    expect(html).toContain('2 Total Employees')
    expect(html).toContain('Add Employee')
    expect(html).toContain('emp-cards-grid')
    expect(html).toContain('Mudra Patel')
    expect(html).toContain('Operations Lead')
    expect(html).toContain('mudra@tejaskpai.com')
    expect(html).toContain('Aagam Shah')
    expect(html).toContain('Inactive')
    expect(html).toContain('Created Date')
    expect(html).toContain('Portal ID')
    expect(html).toContain('Onboarding Email')
    expect(html).toContain('Assigned Projects')
    expect(html).toContain('2.00 MB / 5.00 GB')
    expect(html).toContain('Edit Employee')
    expect(html).toContain('View Details')
    expect(html).toContain('View Assigned Projects')
    expect(html).toContain('Open Company Mailbox')
    expect(html).toContain('Deactivate Account')
    expect(html).not.toContain('Activate All Pending')
    expect(html).toContain('pending Admin activation')
    expect(html).toContain('View Inactive (1)')
    expect(html).not.toContain('Delete Account')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-expanded="false"')

    // Non-admin employee cannot see Admin user management actions
    const empHtml = renderToStaticMarkup(
      React.createElement(EmployeesPage, {
        users: [{ id: 'emp-1', full_name: 'Mudra Patel', email: 'mudra@tejaskpai.com', is_active: true }],
        projects: [],
        mailboxes: [],
        currentUser: { id: 'emp-1', full_name: 'Mudra Patel', role: 'employee', is_active: true },
        initialExpandedIds: ['emp-1'],
      })
    )
    expect(empHtml).not.toContain('Add Employee')
    expect(empHtml).not.toContain('Edit Employee')
    expect(empHtml).not.toContain('Deactivate Account')
    expect(empHtml).not.toContain('Delete Account')
    expect(empHtml).not.toContain('Team Member')
    expect(empHtml).not.toContain('Account Specialist')
    expect(html).not.toContain('>Department<')
    expect(html).not.toContain('>Contact Number<')
    expect(html).not.toContain('Attendance')
    expect(html).not.toContain('Certificates')

    const adminEmployeesHtml = renderToStaticMarkup(
      React.createElement(EmployeesPage, {
        users: [
          {
            id: 'emp-admin',
            full_name: 'Admin User',
            email: 'admin@tejaskpai.com',
            role: 'admin',
            is_active: true,
          },
          {
            id: 'emp-legacy',
            full_name: 'Legacy User',
            email: 'legacy@gmail.com',
            role: 'employee',
            is_active: true,
          },
        ],
        projects: [],
        mailboxes: [],
        currentUser: { id: 'emp-admin', full_name: 'Admin User', role: 'admin', is_active: true },
        query: '',
        initialExpandedIds: ['emp-legacy'],
        onRefresh: () => {},
        notify: () => {},
      })
    )
    expect(adminEmployeesHtml).toContain('Delete Account')
    expect(adminEmployeesHtml).toContain('Pending @tejaskpai.com')
    expect(adminEmployeesHtml).not.toContain('<span>legacy@gmail.com</span>')

    const settingsTableEmployee = renderToStaticMarkup(
      React.createElement(SettingsPage, {
        currentUser: { id: 'emp-1', full_name: 'Mudra Patel', role: 'employee', is_active: true },
        users: [
          { id: 'emp-1', full_name: 'Mudra Patel', email: 'mudra@tejaskpai.com', job_title: 'Lead', is_active: true },
          { id: 'emp-2', full_name: 'Aagam Shah', email: 'aagam@tejaskpai.com', job_title: 'Coord', is_active: true },
        ],
        gmailStatus: { status: 'Not Connected' },
        activeTab: 'Team & access',
        onRefreshUsers: () => {},
        onRefreshGmail: () => {},
        notify: () => {},
      })
    )
    expect(settingsTableEmployee).toContain('Administrator access required')
    expect(settingsTableEmployee).not.toContain(' Edit</button>')
    expect(settingsTableEmployee).not.toContain(' Delete</button>')

    const settingsTableAdmin = renderToStaticMarkup(
      React.createElement(SettingsPage, {
        currentUser: { id: 'emp-admin', full_name: 'Admin', role: 'admin', is_active: true },
        users: [
          { id: 'emp-admin', full_name: 'Admin', email: 'admin@tejaskpai.com', job_title: 'Admin', is_active: true },
          { id: 'emp-2', full_name: 'Aagam Shah', email: 'aagam@tejaskpai.com', job_title: 'Coord', is_active: true },
        ],
        gmailStatus: { status: 'Not Connected' },
        activeTab: 'Team & access',
        onRefreshUsers: () => {},
        onRefreshGmail: () => {},
        notify: () => {},
      })
    )
    expect(settingsTableAdmin).toContain(' Edit</button>')
    expect(settingsTableAdmin).toContain(' Delete</button>')
    expect(settingsTableAdmin).toContain('madmin-domain-suffix">@tejaskpai.com</span>')
    expect(settingsTableAdmin).toContain('aria-label="Show password"')
  })

  it('renders Portal Activity & Company Inbox Dashboard without Domains card, showing Projects & Delivery, Mailboxes & analytics chart', () => {
    const dashHtml = renderToStaticMarkup(
      React.createElement(DashboardView, {
        data: { kpis: { total_projects: 2, completed_projects: 1, ongoing_projects: 1, incoming_emails: 12, outgoing_emails: 8, total_emails: 20 } },
        users: [
          { id: 'emp-1', full_name: 'Mudra Patel', role: 'employee', is_active: true },
          { id: 'emp-2', full_name: 'Aagam Shah', role: 'employee', is_active: true },
        ],
        clients: [
          { id: 'cli-1', company_name: 'Veridian Energy Analytics', status: 'Active' },
        ],
        projects: [
          { id: 'prj-1', name: 'API Hardening', assigned_employee_id: 'emp-1', status: 'In Progress' },
          { id: 'prj-2', name: 'Portal Rollout', assigned_employee_id: 'emp-2', status: 'Completed' },
        ],
        mailOverview: {
          mailbox: { email_address: 'mudra@tejaskpai.com', status: 'active' },
          storage: { used_bytes: 2097152, quota_bytes: 5368709120 },
          counts: { InboxUnread: 3 },
        },
        adminMailboxes: [
          { id: 'mb-1', email_address: 'mudra@tejaskpai.com', status: 'active', quota_bytes: 5368709120 },
        ],
        gmailStatus: { status: 'connected', connectedEmail: 'sync@tejaskpai.com' },
        loading: false,
        onOpenPage: () => {},
      })
    )

    expect(dashHtml).not.toContain('Welcome back')
    expect(dashHtml).not.toContain('Add Domain')
    expect(dashHtml).toContain('EMAILS SENT')
    expect(dashHtml).toContain('EMAILS RECEIVED')
    expect(dashHtml).toContain('DELIVERY RATE')
    expect(dashHtml).toContain('BOUNCE RATE')
    expect(dashHtml).toContain('Projects &amp; Delivery')
    expect(dashHtml).toContain('Open Projects')
    expect(dashHtml).toContain('Mailboxes')
    expect(dashHtml).toContain('Add Mailbox')
    expect(dashHtml).toContain('Portal Activity &amp; Mail Analytics')
    expect(dashHtml).toContain('Team Workload')
    expect(dashHtml).toContain('2.00 MB')
    expect(dashHtml).toContain('3 unread')
    expect(dashHtml).toContain('dk-bar-chart')

    const emptyHtml = renderToStaticMarkup(
      React.createElement(DashboardView, {
        data: { kpis: { unread_emails: 0, total_emails: 0 } },
        users: [],
        mailOverview: null,
        adminMailboxes: [],
        loading: false,
      })
    )
    expect(emptyHtml).toContain('EMAILS SENT')
    expect(emptyHtml).toContain('Portal Activity &amp; Mail Analytics')

    const loadingHtml = renderToStaticMarkup(
      React.createElement(DashboardView, {
        data: null,
        mailOverview: null,
        loading: true,
      })
    )
    expect(loadingHtml).toContain('dk-skeleton-stack')

    for (const filePath of [
      'index.html',
      'src/App.jsx',
      'src/components/AuthGate.jsx',
      'src/components/ClientPortalView.jsx',
      'src/components/DashboardView.jsx',
      'src/components/InboxAndSettingsView.jsx',
    ]) {
      const content = fs.readFileSync(path.resolve(filePath), 'utf8')
      expect(content).toContain('TEJASKP AI SOFTWARE')
      expect(content).not.toMatch(/Northstar/i)
    }

    const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8')
    expect(indexHtml).toContain('tejaskp-logo.jpg')

    const clientPortalHtml = renderToStaticMarkup(
      React.createElement(ClientPortalView, {
        currentUser: { id: 'client-1', full_name: 'Client User', email: 'client@example.com' },
        clients: [],
        projects: [],
        projectUpdates: [],
        projectDocuments: [],
        communications: [],
        onSignOut: () => {},
        notify: () => {},
      })
    )
    expect(clientPortalHtml).toContain('brand-logo-img')
    expect(clientPortalHtml).toContain('TEJASKP AI SOFTWARE logo')
  })

  it('routes Mailboxes and Projects actions cleanly without redirecting to Settings', () => {
    const dashboardSource = fs.readFileSync(path.resolve('src/components/DashboardView.jsx'), 'utf8')
    expect(dashboardSource).not.toContain("onOpenPage?.('Settings')")
    expect(dashboardSource).toContain('onOpenMailManager')

    const adminMailManagerHtml = renderToStaticMarkup(
      React.createElement(CompanyMailPage, {
        currentUser: { id: 'admin-1', role: 'admin', full_name: 'Company Admin', is_active: true },
        initialSection: 'admin',
        sectionNonce: 1,
        notify: () => {},
      })
    )
    expect(adminMailManagerHtml).toContain('Mail Server Manager')
  })

  it('formats weekday/day, date, and time consistently and avoids artificial dashboard slicing', () => {
    const dLabel = formatPortalDate('2026-12-21')
    expect(dLabel).toMatch(/Mon/)
    expect(dLabel).toMatch(/2026/)
    expect(dLabel).toMatch(/Dec/)

    const dtLabel = formatPortalDateTime('2026-12-21T16:50:00Z')
    expect(dtLabel).toMatch(/Mon/)
    expect(dtLabel).toMatch(/2026/)
    expect(dtLabel).toMatch(/\d{1,2}:\d{2}/)

    expect(formatPortalSmartDate('2026-12-21')).toBe(dLabel)
    expect(formatPortalSmartDate('2026-12-21T16:50:00Z')).toBe(dtLabel)
    expect(formatMailDate('2026-12-21T16:50:00Z')).toBe(dtLabel)
    expect(formatMailDateTime('2026-12-21T16:50:00Z')).toBe(dtLabel)

    expect(matchesDateRange('2026-10-15', '', '')).toBe(true)
    expect(matchesDateRange('2026-10-15', '2026-10-01', '2026-10-31')).toBe(true)
    expect(matchesDateRange('2026-12-15', '2026-10-01', '2026-10-31')).toBe(false)

    const manyProjects = Array.from({ length: 7 }, (_, idx) => ({
      id: `p-${idx + 1}`,
      name: `Unlimited Project ${idx + 1}`,
      status: 'In Progress',
      deadline: `2026-12-${String(10 + idx).padStart(2, '0')}`,
      client: { company_name: `Client ${idx + 1}` },
    }))
    const empDashHtml = renderToStaticMarkup(
      React.createElement(DashboardView, {
        user: { id: 'emp-1', role: 'employee', full_name: 'Emp One', is_active: true },
        projects: manyProjects,
        clients: [],
        followUps: [],
        loading: false,
      })
    )
    expect(empDashHtml).toContain('Unlimited Project 7')
    expect(empDashHtml).toContain('Dashboard start date')
    expect(empDashHtml).toContain('All dates (no record limit)')
  })

  it('renders enhanced SettingsPage actions, team search/status filters, security audit controls, and embedded My Account tab', () => {
    const baseProps = {
      currentUser: { id: 'admin-1', role: 'admin', full_name: 'Portal Admin', email: 'admin@tejaskpai.com', portal_id: 'admin', is_active: true },
      users: [
        { id: 'admin-1', full_name: 'Portal Admin', email: 'admin@tejaskpai.com', portal_id: 'admin', role: 'admin', job_title: 'Admin', is_active: true },
        { id: 'emp-1', full_name: 'Dev Patel', email: 'dev.patel@tejaskpai.com', portal_id: 'dev.patel', role: 'employee', job_title: 'Developer', is_active: true },
      ],
      clients: [{ id: 'cli-1', company_name: 'Veridian Energy Analytics' }],
      projects: [{ id: 'prj-1', name: 'Telemetry API' }],
      adminMailboxes: [{ id: 'mb-1', user_id: 'emp-1', email_address: 'dev.patel@tejaskpai.com', status: 'active' }],
      gmailStatus: { status: 'Connected' },
      onRefreshUsers: () => {},
      onRefreshGmail: () => {},
      onOpenPage: () => {},
      onOpenMailManager: () => {},
      notify: () => {},
    }

    const generalHtml = renderToStaticMarkup(React.createElement(SettingsPage, { ...baseProps, activeTab: 'General' }))
    expect(generalHtml).toContain('Quick administration actions')
    expect(generalHtml).toContain('Open Mail Server Manager')
    expect(generalHtml).toContain('My Account &amp; Password')

    const teamHtml = renderToStaticMarkup(React.createElement(SettingsPage, { ...baseProps, activeTab: 'Team & access' }))
    expect(teamHtml).toContain('Filter team members...')
    expect(teamHtml).toContain('PORTAL ID')
    expect(teamHtml).toContain('dev.patel@tejaskpai.com (active)')

    const securityHtml = renderToStaticMarkup(React.createElement(SettingsPage, { ...baseProps, activeTab: 'Security' }))
    expect(securityHtml).toContain('Filter logs by actor, action, or summary...')
    expect(securityHtml).toContain('Export CSV')
    expect(securityHtml).toContain('DAY, DATE &amp; TIME')

    const accountHtml = renderToStaticMarkup(React.createElement(SettingsPage, { ...baseProps, activeTab: 'My account' }))
    expect(accountHtml).toContain('Change password')
    expect(accountHtml).toContain('Save Profile')
    expect(accountHtml).toContain('Designation')
    expect(accountHtml).toContain('Email Digital Signature')
  })

  it('builds, previews, appends, and splits composer digital signatures for Admin and Employees', () => {
    const adminSig = buildComposerDigitalSignature({
      user: { id: 'u-admin', role: 'admin', full_name: 'Tejaskumar Patel', job_title: 'Managing Director' },
      mailbox: { email_address: 'admin@tejaskpai.com', display_name: 'Tejaskumar Patel', status: 'active' },
    })
    expect(adminSig).toMatchObject({
      name: 'Tejaskumar Patel',
      designation: 'Managing Director',
      company: 'TEJASKP AI SOFTWARE',
      email: 'admin@tejaskpai.com',
    })
    expect(adminSig.text).toBe(
      '--\nDigital Signature\nTejaskumar Patel\nManaging Director | TEJASKP AI SOFTWARE\nadmin@tejaskpai.com'
    )

    const empSig = buildComposerDigitalSignature({
      user: { id: 'u-emp', role: 'employee', full_name: 'Dev Patel', job_title: 'Software Developer' },
      mailbox: { email_address: 'dev.patel@tejaskpai.com', display_name: 'Dev Patel', status: 'active' },
    })

    // Idempotent append + clean strip for drafts
    const signedOnce = appendDigitalSignatureToBody('Please review the sprint PR.', empSig)
    expect(signedOnce).toBe(
      'Please review the sprint PR.\n\n--\nDigital Signature\nDev Patel\nSoftware Developer | TEJASKP AI SOFTWARE\ndev.patel@tejaskpai.com'
    )
    expect(appendDigitalSignatureToBody(signedOnce, empSig)).toBe(signedOnce)
    expect(stripTrailingDigitalSignature(signedOnce, 'dev.patel@tejaskpai.com')).toBe('Please review the sprint PR.')

    // Quoted message signature stays intact when another user replies
    const replyBody = `Approved.\n\n--- On 2026-12-23, dev.patel@tejaskpai.com wrote ---\n${signedOnce}`
    const signedReply = appendDigitalSignatureToBody(replyBody, adminSig)
    expect(signedReply.endsWith(adminSig.text)).toBe(true)

    const parsedReply = splitBodyAndDigitalSignature(signedReply, 'admin@tejaskpai.com')
    expect(parsedReply.signature).toEqual({
      name: 'Tejaskumar Patel',
      designation: 'Managing Director',
      company: 'TEJASKP AI SOFTWARE',
      email: 'admin@tejaskpai.com',
    })
    expect(parsedReply.body).toContain('dev.patel@tejaskpai.com')

    // MailComposeModal renders live Digital Signature preview for Admin and Employee
    const adminComposeHtml = renderToStaticMarkup(
      React.createElement(MailComposeModal, {
        open: true,
        isAdmin: true,
        currentUser: { id: 'u-admin', role: 'admin', full_name: 'Tejaskumar Patel', job_title: 'Managing Director' },
        mailbox: { email_address: 'admin@tejaskpai.com', display_name: 'Tejaskumar Patel', status: 'active' },
        initialMode: 'new',
        onClose: () => {},
        onSent: () => {},
        onDraftChanged: () => {},
        notify: () => {},
      })
    )
    expect(adminComposeHtml).toContain('cmail-signature-preview')
    expect(adminComposeHtml).toContain('Tejaskumar Patel')
    expect(adminComposeHtml).toContain('Managing Director · TEJASKP AI SOFTWARE')
    expect(adminComposeHtml).toContain('Added at end of email by admin@tejaskpai.com')

    const empComposeHtml = renderToStaticMarkup(
      React.createElement(MailComposeModal, {
        open: true,
        isAdmin: false,
        currentUser: { id: 'u-emp', role: 'employee', full_name: 'Dev Patel', job_title: 'Software Developer' },
        mailbox: { email_address: 'dev.patel@tejaskpai.com', display_name: 'Dev Patel', status: 'active' },
        initialMode: 'new',
        onClose: () => {},
        onSent: () => {},
        onDraftChanged: () => {},
        notify: () => {},
      })
    )
    expect(empComposeHtml).toContain('Dev Patel')
    expect(empComposeHtml).toContain('Software Developer · TEJASKP AI SOFTWARE')
    expect(empComposeHtml).toContain('Added at end of email by dev.patel@tejaskpai.com')

    // MailMessageDetail renders the Digital Signature card cleanly for signed emails
    const detailHtml = renderToStaticMarkup(
      React.createElement(MailMessageDetail, {
        detail: {
          item: {
            id: 'item-sig-1',
            folder: 'Inbox',
            recipient_role: 'to',
            message: {
              id: 'msg-sig-1',
              subject: 'Signed release notes',
              from_name: 'Dev Patel',
              from_email: 'dev.patel@tejaskpai.com',
              to_emails: ['admin@tejaskpai.com'],
              cc_emails: [],
              body_text: signedOnce,
              body_html: null,
              sent_at: '2026-12-23T10:00:00Z',
              attachments: [],
            },
          },
          thread: [],
          deliveries: [],
        },
        loading: false,
        error: '',
        busy: false,
        onBack: () => {},
        onReply: () => {},
        onForward: () => {},
        onEditDraft: () => {},
        onToggleStar: () => {},
        onToggleUnread: () => {},
        onToggleArchive: () => {},
        onMoveToTrash: () => {},
        onRestore: () => {},
        onPermanentDelete: () => {},
        onDownloadAttachment: () => {},
      })
    )
    expect(detailHtml).toContain('cmail-signature-card')
    expect(detailHtml).toContain('Please review the sprint PR.')
    expect(detailHtml).toContain('Dev Patel')
    expect(detailHtml).toContain('Software Developer · TEJASKP AI SOFTWARE')
    expect(detailHtml).toContain('dev.patel@tejaskpai.com')
  })
})
