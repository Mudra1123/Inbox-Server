import express from 'express'
import { asyncHandler, HttpError, mapSupabaseError } from '../utils/errors.js'
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../utils/exporters.js'
import { canUserAccessClient } from './clients.js'
import { canAccessProjectDocuments } from './projects.js'
import { canUserAccessConversation, canUserAccessEmail, loadAccessibleProjectLinkContext } from './inbox.js'

const MONTH_DEFS = [
  { index: 1, key: '2026-01', label: 'Jan', name: 'January 2026' },
  { index: 2, key: '2026-02', label: 'Feb', name: 'February 2026' },
  { index: 3, key: '2026-03', label: 'Mar', name: 'March 2026' },
  { index: 4, key: '2026-04', label: 'Apr', name: 'April 2026' },
  { index: 5, key: '2026-05', label: 'May 2026' },
  { index: 6, key: '2026-06', label: 'Jun', name: 'June 2026' },
]

const COMPLETED_STATUSES = new Set(['Completed', 'Delivered'])
const ONGOING_STATUSES = new Set(['In Progress', 'Waiting for Client', 'Under Review', 'Revision Required'])
const PENDING_STATUSES = new Set(['New', 'Assigned', 'On Hold'])

function ym(dateVal) {
  return dateVal ? String(dateVal).slice(0, 7) : ''
}

function monthEnd(ymKey) {
  const [y, m] = ymKey.split('-').map(Number)
  const lastDay = new Date(y, m, 0).getDate()
  return `${ymKey}-${String(lastDay).padStart(2, '0')}`
}

export function createReportsRouter({ getDb, requireAuth }) {
  const router = express.Router()
  router.use('/reports', requireAuth)

  async function fetchCoreDatasets(db, user) {
    const [
      { data: clients, error: cErr },
      { data: leads, error: lErr },
      { data: projects, error: pErr },
      { data: communications, error: cmErr },
      { data: followUps, error: fErr },
      { data: conversations, error: cvErr },
      { data: emails, error: emErr },
      { data: emailAttachments, error: attErr },
      linkCtx,
    ] = await Promise.all([
      db
        .from('clients')
        .select('*, assigned_employee:users!clients_assigned_employee_id_fkey(id, full_name, avatar_initials)')
        .order('date_added', { ascending: false }),
      db
        .from('leads')
        .select('*, assigned_employee:users!leads_assigned_employee_id_fkey(id, full_name, avatar_initials)')
        .order('date_added', { ascending: false }),
      db
        .from('projects')
        .select(`
          *,
          client:clients(id, client_code, name, company_name, email, assigned_employee_id),
          assigned_employee:users!projects_assigned_employee_id_fkey(id, full_name, avatar_initials)
        `)
        .order('assigned_date', { ascending: false }),
      db
        .from('communication_logs')
        .select(`
          *,
          client:clients(id, client_code, name, company_name, assigned_employee_id),
          project:projects(id, project_code, name, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)),
          employee:users!communication_logs_employee_id_fkey(id, full_name, avatar_initials)
        `)
        .order('occurred_at', { ascending: false }),
      db
        .from('follow_ups')
        .select(`
          *,
          client:clients(id, client_code, name, company_name, assigned_employee_id),
          project:projects(id, project_code, name, assigned_employee_id, created_by, client:clients(id, assigned_employee_id)),
          assigned_employee:users!follow_ups_assigned_employee_id_fkey(id, full_name, avatar_initials)
        `)
        .order('due_date', { ascending: true }),
      db
        .from('conversations')
        .select('id, client_id, subject, last_message_at, client:clients(id, assigned_employee_id)')
        .order('last_message_at', { ascending: false }),
      db
        .from('emails')
        .select(`
          id,
          conversation_id,
          client_id,
          subject,
          from_name,
          from_email,
          direction,
          folder,
          is_unread,
          is_matched,
          sent_at,
          client:clients(id, company_name, assigned_employee_id)
        `)
        .order('sent_at', { ascending: false }),
      db
        .from('email_attachments')
        .select('id, email_id, size_bytes'),
      loadAccessibleProjectLinkContext(db, user),
    ])

    const firstErr = cErr || lErr || pErr || cmErr || fErr || cvErr || emErr || attErr
    if (firstErr) throw mapSupabaseError(firstErr, 'Failed to aggregate report data')

    const authorizedClients = (clients || []).filter((c) => canUserAccessClient(user, c))
    const authorizedProjects = (projects || []).filter((p) => canAccessProjectDocuments(user, p))
    const authorizedComms = (communications || []).filter((cm) => Boolean(user && user.is_active && cm))
    const authorizedFollowUps = (followUps || []).filter((fu) => Boolean(user && user.is_active && fu))
    const authorizedConversations = (conversations || []).filter((cv) =>
      canUserAccessConversation(user, cv, [], linkCtx.accessibleConversationIds)
    )
    const authorizedEmails = (emails || []).filter((em) =>
      canUserAccessEmail(user, em, linkCtx.accessibleConversationIds)
    )
    const authorizedEmailIds = new Set(authorizedEmails.map((em) => em.id))
    const authorizedAttachments = (emailAttachments || []).filter((att) => authorizedEmailIds.has(att.email_id))

    return {
      clients: authorizedClients,
      leads: leads || [],
      projects: authorizedProjects,
      communications: authorizedComms,
      followUps: authorizedFollowUps,
      conversations: authorizedConversations,
      emails: authorizedEmails,
      emailAttachments: authorizedAttachments,
    }
  }

  router.get('/reports/dashboard', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const {
      clients,
      leads,
      projects,
      communications,
      followUps,
      conversations,
      emails,
      emailAttachments,
    } = await fetchCoreDatasets(db, req.user)
    const today = new Date().toISOString().slice(0, 10)

    const activeClients = clients.filter((c) => c.status === 'Active')
    const completedProjects = projects.filter((p) => COMPLETED_STATUSES.has(p.status))
    const ongoingProjects = projects.filter((p) => ONGOING_STATUSES.has(p.status))
    const pendingProjects = projects.filter((p) => PENDING_STATUSES.has(p.status))
    const cancelledProjects = projects.filter((p) => p.status === 'Cancelled')

    const pendingFollowUps = followUps.filter((f) => f.status === 'Pending')
    const upcomingFollowUpsList = pendingFollowUps.filter((f) => f.due_date >= today)
    const overdueFollowUpsList = pendingFollowUps.filter((f) => f.due_date < today)

    const monthlyProjectAssignments = MONTH_DEFS.map((m) => {
      const assigned = projects.filter((p) => ym(p.assigned_date) === m.key).length
      const completed = projects.filter((p) => {
        if (!COMPLETED_STATUSES.has(p.status)) return false
        const compDate = p.delivery_date || p.updated_at || p.assigned_date
        return ym(compDate) === m.key
      }).length
      const delivered = projects.filter((p) => p.status === 'Delivered' && ym(p.delivery_date || p.updated_at) === m.key).length
      return { month: m.label, monthKey: m.key, assigned, completed, delivered }
    })

    let runningClients = clients.filter((c) => ym(c.date_added) < '2026-01').length
    const clientGrowth = MONTH_DEFS.map((m) => {
      const added = clients.filter((c) => ym(c.date_added) === m.key).length
      runningClients += added
      return { month: m.label, monthKey: m.key, new_clients: added, total_clients: runningClients }
    })

    const projectCompletionStats = [
      { name: 'Completed', value: completedProjects.length, color: '#3e9b77' },
      { name: 'Ongoing', value: ongoingProjects.length, color: '#4f75d9' },
      { name: 'Pending', value: pendingProjects.length, color: '#e8b44d' },
      { name: 'Cancelled', value: cancelledProjects.length, color: '#c97a73' },
    ].filter((item) => item.value > 0)

    const clientProjMap = new Map()
    for (const p of projects) {
      const label = p.client?.company_name || 'Unknown'
      const cur = clientProjMap.get(label) || { client: label, total: 0, completed: 0, active: 0 }
      cur.total += 1
      if (COMPLETED_STATUSES.has(p.status)) cur.completed += 1
      else if (p.status !== 'Cancelled') cur.active += 1
      clientProjMap.set(label, cur)
    }
    const clientWiseProjectDistribution = Array.from(clientProjMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 6)

    const leadPipelineStages = ['New Lead', 'Contacted', 'Interested', 'Negotiation', 'Converted', 'Active Client']
    const leadConversionStats = leadPipelineStages.map((stage) => ({
      stage,
      count: leads.filter((l) => l.status === stage).length,
    }))
    const convertedLeadsCount = leads.filter((l) => l.status === 'Converted' || l.status === 'Active Client').length

    const upcomingDeadlines = projects
      .filter((p) => !COMPLETED_STATUSES.has(p.status) && p.status !== 'Cancelled' && p.deadline)
      .sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)))
      .slice(0, 5)

    const sortedEmails = [...emails].sort((a, b) =>
      String(b.sent_at || '').localeCompare(String(a.sent_at || ''))
    )
    const unreadEmailsCount = emails.filter((e) => Boolean(e.is_unread)).length
    const incomingEmailsCount = emails.filter((e) => e.direction !== 'outgoing').length
    const outgoingEmailsCount = emails.filter((e) => e.direction === 'outgoing').length
    const matchedEmailsCount = emails.filter((e) => Boolean(e.is_matched || e.client_id)).length
    const unmatchedEmailsCount = emails.length - matchedEmailsCount

    const monthlyEmailVolume = MONTH_DEFS.map((m) => {
      const monthEmails = emails.filter((e) => ym(e.sent_at) === m.key)
      const incoming = monthEmails.filter((e) => e.direction !== 'outgoing').length
      const outgoing = monthEmails.filter((e) => e.direction === 'outgoing').length
      return {
        month: m.label,
        monthKey: m.key,
        incoming,
        outgoing,
        total: monthEmails.length,
      }
    })

    const emailMatchingStats = [
      { name: 'Matched to clients', value: matchedEmailsCount, color: '#3e9b77' },
      { name: 'Unmatched', value: unmatchedEmailsCount, color: '#e8b44d' },
    ].filter((item) => item.value > 0)

    const recentEmails = sortedEmails.slice(0, 6).map((e) => ({
      id: e.id,
      conversation_id: e.conversation_id,
      subject: e.subject,
      from_name: e.from_name,
      from_email: e.from_email,
      direction: e.direction,
      folder: e.folder,
      is_unread: Boolean(e.is_unread),
      is_matched: Boolean(e.is_matched || e.client_id),
      sent_at: e.sent_at,
      client: e.client ? { id: e.client.id, company_name: e.client.company_name } : null,
    }))

    res.json({
      kpis: {
        total_clients: clients.length,
        total_leads: leads.length,
        active_clients: activeClients.length,
        total_projects: projects.length,
        completed_projects: completedProjects.length,
        ongoing_projects: ongoingProjects.length,
        pending_projects: pendingProjects.length,
        total_conversations: conversations.length + communications.length,
        email_conversations: conversations.length,
        communication_logs_count: communications.length,
        total_emails: emails.length,
        unread_emails: unreadEmailsCount,
        incoming_emails: incomingEmailsCount,
        outgoing_emails: outgoingEmailsCount,
        matched_emails: matchedEmailsCount,
        unmatched_emails: unmatchedEmailsCount,
        email_attachments_count: emailAttachments.length,
        upcoming_follow_ups: upcomingFollowUpsList.length,
        overdue_follow_ups: overdueFollowUpsList.length,
        lead_conversion_rate: leads.length ? Math.round((convertedLeadsCount / leads.length) * 100) : 0,
      },
      charts: {
        monthly_project_assignments: monthlyProjectAssignments,
        client_growth: clientGrowth,
        project_completion_stats: projectCompletionStats,
        client_project_distribution: clientWiseProjectDistribution,
        lead_conversion_stats: leadConversionStats,
        monthly_email_volume: monthlyEmailVolume,
        email_matching_stats: emailMatchingStats,
      },
      lists: {
        upcoming_deadlines: upcomingDeadlines,
        upcoming_follow_ups: upcomingFollowUpsList.slice(0, 6),
        overdue_follow_ups: overdueFollowUpsList.slice(0, 6),
        recent_communications: communications.slice(0, 6),
        recent_emails: recentEmails,
      },
    })
  }))

  router.get('/reports/monthly', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { clients, projects, communications, followUps } = await fetchCoreDatasets(db, req.user)

    const clientId = req.query.client_id || ''
    const employeeId = req.query.employee_id || ''
    const projectId = req.query.project_id || ''
    const selectedMonthNum = req.query.month ? Number(req.query.month) : 6

    const filteredClients = clients.filter((c) => {
      if (clientId && c.id !== clientId) return false
      if (employeeId && c.assigned_employee_id !== employeeId) return false
      return true
    })
    const filteredProjects = projects.filter((p) => {
      if (clientId && p.client_id !== clientId) return false
      if (employeeId && p.assigned_employee_id !== employeeId) return false
      if (projectId && p.id !== projectId) return false
      return true
    })
    const filteredComms = communications.filter((cm) => {
      if (clientId && cm.client_id !== clientId) return false
      if (employeeId && cm.employee_id !== employeeId) return false
      if (projectId && cm.project_id !== projectId) return false
      return true
    })
    const filteredFollowUps = followUps.filter((fu) => {
      if (clientId && fu.client_id !== clientId) return false
      if (employeeId && fu.assigned_employee_id !== employeeId) return false
      if (projectId && fu.project_id !== projectId) return false
      return true
    })

    const months = MONTH_DEFS.map((m) => {
      const endOfMonth = monthEnd(m.key)
      const monthClients = filteredClients.filter((c) => ym(c.date_added) === m.key)
      const monthComms = filteredComms.filter((cm) => ym(cm.occurred_at) === m.key)
      const monthAssigned = filteredProjects.filter((p) => ym(p.assigned_date) === m.key)
      const monthCompleted = filteredProjects.filter((p) => {
        if (!COMPLETED_STATUSES.has(p.status)) return false
        return ym(p.delivery_date || p.updated_at || p.assigned_date) === m.key
      })
      const monthDelivered = filteredProjects.filter(
        (p) => p.status === 'Delivered' && ym(p.delivery_date || p.updated_at) === m.key
      )
      const monthPending = filteredProjects.filter(
        (p) =>
          p.assigned_date <= endOfMonth &&
          !COMPLETED_STATUSES.has(p.status) &&
          p.status !== 'Cancelled'
      )
      const monthFollowUps = filteredFollowUps.filter((fu) => ym(fu.due_date) === m.key)

      return {
        month_index: m.index,
        month_key: m.key,
        month_label: m.label,
        month_name: m.name,
        stats: {
          new_clients: monthClients.length,
          client_communications: monthComms.length,
          projects_assigned: monthAssigned.length,
          projects_completed: monthCompleted.length,
          projects_delivered: monthDelivered.length,
          pending_projects: monthPending.length,
          follow_up_activities: monthFollowUps.length,
        },
        records: {
          clients: monthClients,
          communications: monthComms,
          projects: monthAssigned,
          follow_ups: monthFollowUps,
        },
      }
    })

    const activeMonth = months.find((m) => m.month_index === selectedMonthNum) || months[5]
    res.json({ months, selected: activeMonth })
  }))

  router.get('/reports/clients', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { clients, projects, communications, followUps } = await fetchCoreDatasets(db, req.user)

    const report = clients.map((c) => {
      const cProjects = projects.filter((p) => p.client_id === c.id)
      const cComms = communications.filter((cm) => cm.client_id === c.id)
      const cFollowUps = followUps.filter((f) => f.client_id === c.id)
      return {
        id: c.id,
        client_code: c.client_code,
        name: c.name,
        company_name: c.company_name,
        email: c.email,
        city: c.city,
        country: c.country,
        status: c.status,
        date_added: c.date_added,
        assigned_employee: c.assigned_employee?.full_name || 'Unassigned',
        total_projects: cProjects.length,
        completed_projects: cProjects.filter((p) => COMPLETED_STATUSES.has(p.status)).length,
        ongoing_projects: cProjects.filter((p) => ONGOING_STATUSES.has(p.status)).length,
        pending_projects: cProjects.filter((p) => PENDING_STATUSES.has(p.status)).length,
        total_communications: cComms.length,
        open_follow_ups: cFollowUps.filter((f) => f.status === 'Pending').length,
        is_demo: c.is_demo,
      }
    })

    res.json({ report })
  }))

  router.get('/reports/projects', requireAuth, asyncHandler(async (req, res) => {
    const db = getDb(req.accessToken)
    const { projects } = await fetchCoreDatasets(db, req.user)
    const report = projects.map((p) => ({
      id: p.id,
      project_code: p.project_code,
      name: p.name,
      client_name: p.client?.company_name || '—',
      client_email: p.client?.email || '—',
      category: p.category,
      status: p.status,
      priority: p.priority,
      assigned_date: p.assigned_date,
      start_date: p.start_date,
      deadline: p.deadline,
      delivery_date: p.delivery_date,
      progress: p.progress,
      amount: p.amount,
      assigned_employee: p.assigned_employee?.full_name || 'Unassigned',
      final_delivery_link: p.final_delivery_link || '',
      is_demo: p.is_demo,
    }))
    res.json({ report })
  }))

  router.get('/reports/export', requireAuth, asyncHandler(async (req, res) => {
    const reportType = String(req.query.reportType || 'jan_jun_summary')
    const format = String(req.query.format || 'csv').toLowerCase()
    if (!['csv', 'xlsx', 'pdf'].includes(format)) {
      throw new HttpError(400, 'Export format must be csv, xlsx, or pdf')
    }

    const db = getDb(req.accessToken)
    const { clients, leads, projects, communications, followUps } = await fetchCoreDatasets(db, req.user)

    let title = 'CRM Report'
    let subtitle = 'Company Inbox & CRM Portal · Canadian Client Records'
    let columns = []
    let rows = []

    if (reportType === 'client_database') {
      title = 'Client Database Report'
      columns = [
        { header: 'Client ID', key: 'client_code', width: 14 },
        { header: 'Contact Name', key: 'name', width: 22 },
        { header: 'Company', key: 'company_name', width: 24 },
        { header: 'Email', key: 'email', width: 28 },
        { header: 'City', key: 'city', width: 16 },
        { header: 'Country', key: 'country', width: 14 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'Date Added', key: 'date_added', width: 14 },
        { header: 'Employee', key: 'employee', width: 20 },
      ]
      rows = clients.map((c) => ({
        client_code: c.client_code,
        name: c.name,
        company_name: c.company_name,
        email: c.email,
        city: c.city || '—',
        country: c.country,
        status: c.status,
        date_added: c.date_added,
        employee: c.assigned_employee?.full_name || 'Unassigned',
      }))
    } else if (reportType === 'lead_report') {
      title = 'Lead Pipeline Report'
      columns = [
        { header: 'Lead ID', key: 'lead_code', width: 14 },
        { header: 'Contact', key: 'contact_name', width: 20 },
        { header: 'Company', key: 'company_name', width: 24 },
        { header: 'Email', key: 'email', width: 26 },
        { header: 'City', key: 'city', width: 14 },
        { header: 'Stage', key: 'status', width: 16 },
        { header: 'Follow-up Date', key: 'follow_up_date', width: 16 },
        { header: 'Est. Value', key: 'estimated_value', width: 14 },
        { header: 'Owner', key: 'employee', width: 20 },
      ]
      rows = leads.map((l) => ({
        lead_code: l.lead_code,
        contact_name: l.contact_name,
        company_name: l.company_name,
        email: l.email,
        city: l.city || '—',
        status: l.status,
        follow_up_date: l.follow_up_date || '—',
        estimated_value: l.estimated_value != null ? `$${Number(l.estimated_value).toFixed(2)}` : '—',
        employee: l.assigned_employee?.full_name || 'Unassigned',
      }))
    } else if (reportType === 'project_assignment') {
      title = 'Project Assignment Report'
      columns = [
        { header: 'Project ID', key: 'project_code', width: 14 },
        { header: 'Project Name', key: 'name', width: 28 },
        { header: 'Client', key: 'client', width: 24 },
        { header: 'Category', key: 'category', width: 16 },
        { header: 'Priority', key: 'priority', width: 12 },
        { header: 'Assigned Date', key: 'assigned_date', width: 15 },
        { header: 'Deadline', key: 'deadline', width: 15 },
        { header: 'Status', key: 'status', width: 18 },
        { header: 'Employee', key: 'employee', width: 20 },
      ]
      rows = projects.map((p) => ({
        project_code: p.project_code,
        name: p.name,
        client: p.client?.company_name || '—',
        category: p.category,
        priority: p.priority,
        assigned_date: p.assigned_date || '—',
        deadline: p.deadline || '—',
        status: p.status,
        employee: p.assigned_employee?.full_name || 'Unassigned',
      }))
    } else if (reportType === 'project_completion') {
      title = 'Project Completion & Delivery Report'
      columns = [
        { header: 'Project ID', key: 'project_code', width: 14 },
        { header: 'Project Name', key: 'name', width: 28 },
        { header: 'Client', key: 'client', width: 24 },
        { header: 'Status', key: 'status', width: 16 },
        { header: 'Progress %', key: 'progress', width: 12 },
        { header: 'Delivery Date', key: 'delivery_date', width: 15 },
        { header: 'Delivery Link', key: 'final_delivery_link', width: 32 },
      ]
      rows = projects
        .filter((p) => COMPLETED_STATUSES.has(p.status))
        .map((p) => ({
          project_code: p.project_code,
          name: p.name,
          client: p.client?.company_name || '—',
          status: p.status,
          progress: `${p.progress}%`,
          delivery_date: p.delivery_date || '—',
          final_delivery_link: p.final_delivery_link || '—',
        }))
    } else if (reportType === 'client_wise_project') {
      title = 'Client-wise Project Report'
      columns = [
        { header: 'Client ID', key: 'client_code', width: 14 },
        { header: 'Company', key: 'company_name', width: 24 },
        { header: 'Contact', key: 'name', width: 20 },
        { header: 'Total Projects', key: 'total', width: 15 },
        { header: 'Completed', key: 'completed', width: 14 },
        { header: 'Ongoing', key: 'ongoing', width: 14 },
        { header: 'Pending', key: 'pending', width: 14 },
      ]
      rows = clients.map((c) => {
        const cp = projects.filter((p) => p.client_id === c.id)
        return {
          client_code: c.client_code,
          company_name: c.company_name,
          name: c.name,
          total: cp.length,
          completed: cp.filter((p) => COMPLETED_STATUSES.has(p.status)).length,
          ongoing: cp.filter((p) => ONGOING_STATUSES.has(p.status)).length,
          pending: cp.filter((p) => PENDING_STATUSES.has(p.status)).length,
        }
      })
    } else if (reportType === 'follow_up_report') {
      title = 'Client Follow-up Report'
      columns = [
        { header: 'Client', key: 'client', width: 24 },
        { header: 'Follow-up Title', key: 'title', width: 28 },
        { header: 'Due Date', key: 'due_date', width: 14 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'Assigned To', key: 'employee', width: 20 },
        { header: 'Related Project', key: 'project', width: 24 },
      ]
      rows = followUps.map((f) => ({
        client: f.client?.company_name || '—',
        title: f.title,
        due_date: f.due_date,
        status: f.status,
        employee: f.assigned_employee?.full_name || 'Unassigned',
        project: f.project?.name || '—',
      }))
    } else if (reportType === 'monthly_activity' || reportType === 'jan_jun_summary') {
      title = reportType === 'monthly_activity' ? 'Monthly Activity Report (Jan–Jun 2026)' : 'January–June 2026 Summary Report'
      subtitle = 'Historical business metrics from January 1, 2026 to June 30, 2026'
      columns = [
        { header: 'Month', key: 'month', width: 18 },
        { header: 'New Clients', key: 'new_clients', width: 14 },
        { header: 'Communications', key: 'communications', width: 16 },
        { header: 'Assigned', key: 'assigned', width: 12 },
        { header: 'Completed', key: 'completed', width: 13 },
        { header: 'Delivered', key: 'delivered', width: 13 },
        { header: 'Pending', key: 'pending', width: 12 },
        { header: 'Follow-ups', key: 'follow_ups', width: 13 },
      ]
      rows = MONTH_DEFS.map((m) => {
        const end = monthEnd(m.key)
        return {
          month: m.name,
          new_clients: clients.filter((c) => ym(c.date_added) === m.key).length,
          communications: communications.filter((cm) => ym(cm.occurred_at) === m.key).length,
          assigned: projects.filter((p) => ym(p.assigned_date) === m.key).length,
          completed: projects.filter((p) => COMPLETED_STATUSES.has(p.status) && ym(p.delivery_date || p.updated_at || p.assigned_date) === m.key).length,
          delivered: projects.filter((p) => p.status === 'Delivered' && ym(p.delivery_date || p.updated_at) === m.key).length,
          pending: projects.filter((p) => p.assigned_date <= end && !COMPLETED_STATUSES.has(p.status) && p.status !== 'Cancelled').length,
          follow_ups: followUps.filter((fu) => ym(fu.due_date) === m.key).length,
        }
      })
    } else {
      throw new HttpError(400, `Unsupported reportType: ${reportType}`)
    }

    const safeFileBase = `${reportType}-${new Date().toISOString().slice(0, 10)}`

    if (format === 'csv') {
      const buf = buildCsvBuffer({ columns, rows })
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.csv"`)
      return res.send(buf)
    }
    if (format === 'xlsx') {
      const buf = await buildXlsxBuffer({ title, columns, rows })
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.xlsx"`)
      return res.send(buf)
    }
    const buf = await buildPdfBuffer({ title, subtitle, columns, rows })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.pdf"`)
    return res.send(buf)
  }))

  return router
}
