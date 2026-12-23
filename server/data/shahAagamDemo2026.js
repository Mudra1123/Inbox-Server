import crypto from 'node:crypto'

export const DEMO_TIMEZONE = 'Asia/Kolkata'
export const DEMO_TIMEZONE_OFFSET = '+05:30'

export const SHAH_AAGAM_EMPLOYEE = Object.freeze({
  full_name: 'Shah Aagam',
  email: 'shah.aagam@tejaskpai.com',
  role: 'employee',
  job_title: 'Project Coordinator',
})

export const SHAH_AAGAM_COLLEAGUES = Object.freeze({
  riya: {
    full_name: 'Riya Mehta',
    email: 'riya.mehta@tejaskpai.com',
    role_title: 'Client Relationship Manager',
  },
  kunal: {
    full_name: 'Kunal Desai',
    email: 'kunal.desai@tejaskpai.com',
    role_title: 'Project Manager',
  },
  dev: {
    full_name: 'Dev Patel',
    email: 'dev.patel@tejaskpai.com',
    role_title: 'Software Developer',
  },
  nisha: {
    full_name: 'Nisha Shah',
    email: 'nisha.shah@tejaskpai.com',
    role_title: 'QA Engineer',
  },
  aarav: {
    full_name: 'Aarav Joshi',
    email: 'aarav.joshi@tejaskpai.com',
    role_title: 'Business Analyst',
  },
})

export function buildDeterministicDemoUuid(seedKey) {
  const hash = crypto.createHash('sha256').update(`northstar-internal-mail-demo:${seedKey}`).digest('hex')
  const part1 = hash.slice(0, 8)
  const part2 = hash.slice(8, 12)
  const part3 = `4${hash.slice(13, 16)}`
  const variantNibble = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16)
  const part4 = `${variantNibble}${hash.slice(17, 20)}`
  const part5 = hash.slice(20, 32)
  return `${part1}-${part2}-${part3}-${part4}-${part5}`
}

export function toAsiaKolkataIso(dateStr, timeStr) {
  const date = new Date(`${dateStr}T${timeStr}${DEMO_TIMEZONE_OFFSET}`)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid Asia/Kolkata timestamp: ${dateStr} ${timeStr}`)
  }
  return `${dateStr}T${timeStr}${DEMO_TIMEZONE_OFFSET}`
}

const RAW_INTERNAL_THREADS = [
  {
    month: 1,
    monthKey: '2026-01',
    sentDate: '2026-01-08',
    replyDate: '2026-01-09',
    colleagueKey: 'riya',
    subject: '2026 Project Planning & Annual Client Delivery Objectives',
    initialBody:
      'Hi Riya Mehta,\n\nI am compiling our internal Q1 project coordination sheet so all account owners stay aligned on annual delivery objectives for 2026. Could you share your top three client relationship milestones for Q1, along with the accounts that need early kickoff reviews this month?\n\nOnce I have your list, I will map coordinator coverage and circulate the consolidated schedule before Monday’s internal standup.\n\nBest regards,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nThanks for pulling the 2026 planning matrix together. On the Client Relationship Management side, our main Q1 objectives are:\n1. Completing annual roadmap check-ins for all active corporate clients by January 28.\n2. Standardizing handover notes between discovery leads and project coordinators.\n3. Reducing average follow-up turnaround time on active accounts to under 24 hours.\n\nI have uploaded the prioritized Q1 account list to our shared planning folder so you can assign coordinator check-ins accordingly.\n\nWarm regards,\nRiya Mehta\nClient Relationship Manager',
  },
  {
    month: 2,
    monthKey: '2026-02',
    sentDate: '2026-02-05',
    replyDate: '2026-02-06',
    colleagueKey: 'aarav',
    subject: 'Client Workflow Requirements & Intake Business Analysis',
    initialBody:
      'Hi Aarav Joshi,\n\nSeveral team leads flagged edge cases in how client intake notes transition into active project records inside Northstar. Before we schedule implementation tickets, could you review whether we need separate validation states for multi-contact accounts and follow-up handoffs?\n\nLet me know what gaps you see in the current workflow specification.\n\nRegards,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nI completed the business analysis review on our client workflow requirements this morning. Two clarifications should resolve those handoff gaps:\n- Treating Leads and Clients as a single unified record eliminates duplicate status updates during conversion.\n- Adding explicit item types for general follow-ups, tasks, and meeting follow-ups keeps coordinator queues clean.\n\nI have updated Section 4 of the Business Requirements Document and flagged the acceptance criteria for Kunal and Dev to review.\n\nBest regards,\nAarav Joshi\nBusiness Analyst',
  },
  {
    month: 3,
    monthKey: '2026-03',
    sentDate: '2026-03-04',
    replyDate: '2026-03-05',
    colleagueKey: 'kunal',
    subject: 'March Sprint Planning & Milestone Dependencies',
    initialBody:
      'Hi Kunal Desai,\n\nAhead of our March sprint planning session, I reviewed the project deliverables due before quarter-end. Two reporting milestones depend on backend API sign-off from Dev’s stream and regression availability from Nisha.\n\nCan you confirm the target freeze dates for Sprint 5 so I can coordinate internal stakeholder demos without rushing QA?\n\nThanks,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nGood alignment check. For Sprint 5, we are locking feature merges on March 18, reserving March 19–24 exclusively for QA verification with Nisha, and running internal project milestone demos on March 26.\n\nPlease slot the client readiness updates into your coordinator tracker under those dates and ping me if any task carries over from Sprint 4.\n\nRegards,\nKunal Desai\nProject Manager',
  },
  {
    month: 4,
    monthKey: '2026-04',
    sentDate: '2026-04-06',
    replyDate: '2026-04-07',
    colleagueKey: 'dev',
    subject: 'Dashboard Development & API Integration Status',
    initialBody:
      'Hi Dev Patel,\n\nWhen coordinators filter project timelines and follow-up counts on the dashboard, we noticed a small delay whenever multiple status widgets reload simultaneously. Are the dashboard summary endpoints already batched, or do we need an integration adjustment before the April release?\n\nBest,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nI profiled the dashboard API integration this morning and found two duplicate aggregate calls firing on filter changes. I consolidated the KPI and chart payloads into `/api/reports/dashboard` and added an index on the date lookup columns.\n\nStaging build response times dropped below 110 ms, and empty-state handling is also covered. Ready for you and Nisha to verify on staging.\n\nBest regards,\nDev Patel\nSoftware Developer',
  },
  {
    month: 5,
    monthKey: '2026-05',
    sentDate: '2026-05-05',
    replyDate: '2026-05-06',
    colleagueKey: 'nisha',
    subject: 'May QA Testing Cycle & Bug Fix Verification',
    initialBody:
      'Hi Nisha Shah,\n\nI checked the May release bug tracker and saw three items marked ready for re-test—specifically modal form validation on mobile widths, CSV date formatting, and duplicate-click guards on save buttons.\n\nHave those fixes cleared your QA regression pass yet, or is there anything our coordination team should hold back from rollout notes?\n\nRegards,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nAll three bug fixes passed QA verification today:\n- Mobile modal scrolling and validation errors render cleanly without page reloads.\n- CSV export dates now format consistently in ISO YYYY-MM-DD.\n- Rapid double-clicks on save actions are debounced and blocked cleanly.\n\nI logged 48/48 passing test cases in the May QA sign-off summary, so we are cleared for release.\n\nBest,\nNisha Shah\nQA Engineer',
  },
  {
    month: 6,
    monthKey: '2026-06',
    sentDate: '2026-06-08',
    replyDate: '2026-06-09',
    colleagueKey: 'kunal',
    subject: 'Mid-Year Project Progress & Delivery Review',
    initialBody:
      'Hi Kunal Desai,\n\nWe are approaching the midpoint of 2026 and compiling the Jan–Jun project delivery review for leadership. Could you confirm which projects are marked Delivered versus Under Review right now, and highlight any scope items carrying into Q3?\n\nBest regards,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nHere is our verified H1 delivery summary:\n- Completed & Delivered on schedule: 4 core client portal engagements.\n- Currently Under Review with zero overdue tasks: 2 active deliverables scheduled to close before June 28.\n- Q3 carryover: only the phase-two reporting export enhancements requested last week.\n\nI have added the delivery metrics table to the mid-year review pack for tomorrow’s internal checkpoint.\n\nBest regards,\nKunal Desai\nProject Manager',
  },
  {
    month: 7,
    monthKey: '2026-07',
    sentDate: '2026-07-06',
    replyDate: '2026-07-07',
    colleagueKey: 'aarav',
    subject: 'Q3 Reporting Requirements & Export Format Specification',
    initialBody:
      'Hi Aarav Joshi,\n\nTeam leads requested clearer monthly breakdowns in our CSV, Excel, and PDF exports—especially grouping client communication counts alongside project completion status. Can you confirm the exact column schema we should support in Q3 reports?\n\nThanks,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nI finalized the Q3 reporting specification so all three export formats stay aligned:\n- Excel (`.xlsx`) includes both an Executive Summary tab and a Client-wise Breakdown sheet.\n- CSV keeps flat UTF-8 columns with unambiguous date headers.\n- PDF renders clean tabular counts for completed, ongoing, pending, and overdue follow-ups.\n\nI shared the field mapping sheet with Dev so implementation stays backward-compatible.\n\nRegards,\nAarav Joshi\nBusiness Analyst',
  },
  {
    month: 8,
    monthKey: '2026-08',
    sentDate: '2026-08-05',
    replyDate: '2026-08-06',
    colleagueKey: 'dev',
    subject: 'Document Management Isolation & Storage Performance',
    initialBody:
      'Hi Dev Patel,\n\nWith project document uploads growing steadily across teams, we want to ensure private bucket permissions and signed download links stay fast without relaxing per-project access boundaries. Have you completed the August storage performance pass?\n\nBest,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nYes—our document management update is live on staging. Every download still verifies project-level authorization before issuing a 60-second signed URL from private storage, and we added batched metadata queries plus strict filename sanitization.\n\nAverage download link generation is now under 45 ms, and unauthorized cross-project requests remain blocked with HTTP 403.\n\nRegards,\nDev Patel\nSoftware Developer',
  },
  {
    month: 9,
    monthKey: '2026-09',
    sentDate: '2026-09-07',
    replyDate: '2026-09-08',
    colleagueKey: 'nisha',
    subject: 'September Release User Acceptance Testing (UAT) Coordination',
    initialBody:
      'Hi Nisha Shah,\n\nOur coordinators are ready to assist with September User Acceptance Testing across role permissions, internal mailbox threads, and follow-up reminders. Can you share the UAT scenario checklist and environment cutoff time?\n\nRegards,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nI published the September UAT checklist in the team workspace. Please have coordinators verify:\n1. Employee vs Administrator route isolation across Clients, Projects, and Company Mail.\n2. Thread reply ordering and attachment downloads inside Company Mail.\n3. Cross-browser layout checks on Chrome and Edge.\n\nPlease log all UAT observations before 5:00 PM Friday so we can finalize sign-off.\n\nWarm regards,\nNisha Shah\nQA Engineer',
  },
  {
    month: 10,
    monthKey: '2026-10',
    sentDate: '2026-10-06',
    replyDate: '2026-10-07',
    colleagueKey: 'riya',
    subject: 'Internal Employee Coordination & Portal Adoption Check-In',
    initialBody:
      'Hi Riya Mehta,\n\nNow that more staff are coordinating daily tasks and follow-ups inside Northstar, a few newer team members asked for a quick walkthrough on linking communication logs and using Company Mail folders effectively. Should we run an internal enablement session next week?\n\nBest,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nThat is a great initiative. Adoption has climbed noticeably since September, and a focused 30-minute enablement session will eliminate ad-hoc status pings.\n\nLet us schedule two short slots next Tuesday and Wednesday, covering unified Clients & Leads updates, follow-up tracking, and Company Mail etiquette. I will send out calendar invites once you confirm attendees.\n\nBest regards,\nRiya Mehta\nClient Relationship Manager',
  },
  {
    month: 11,
    monthKey: '2026-11',
    sentDate: '2026-11-05',
    replyDate: '2026-11-06',
    colleagueKey: 'dev',
    subject: 'November Security Improvements & Backup Verification Drill',
    initialBody:
      'Hi Dev Patel,\n\nFor our November operational audit, I need confirmation that recent authentication rate-limiting updates, RLS policy checks, and automated database backup restore drills are documented and verified. How did this week’s restore verification go?\n\nThanks,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nEverything passed cleanly:\n- Persistent authentication rate limiting and single-use setup token hashing are verified.\n- Column-level user grants and private storage bucket policies passed audit checks.\n- Yesterday’s staging backup restore drill completed with zero data loss and full checksum parity.\n\nI have uploaded the November security and backup verification log for your audit packet.\n\nBest regards,\nDev Patel\nSoftware Developer',
  },
  {
    month: 12,
    monthKey: '2026-12',
    sentDate: '2026-12-15',
    replyDate: '2026-12-16',
    colleagueKey: 'riya',
    subject: '2026 Year-End Operational Review & 2027 Planning',
    initialBody:
      'Hi Riya Mehta,\n\nThank you for all the collaboration across this year’s launches and milestones. Ahead of Friday’s year-end review meeting, I am gathering lessons learned from our project workflows and early capacity targets for Q1 2027.\n\nWhat priorities would you like highlighted in the 2027 roadmap deck?\n\nWarm regards,\nShah Aagam\nProject Coordinator',
    replyBody:
      'Hi Shah Aagam,\n\nThank you for keeping our project coordination running so smoothly throughout 2026! For the 2027 planning deck, let us highlight:\n1. Expanding automated quarterly reporting and SLA dashboards.\n2. Onboarding new coordinators cleanly with standardized playbooks.\n3. Continuing tight collaboration between Engineering, QA, Business Analysis, and Client Relations.\n\nLooking forward to finalizing the 2027 roadmap together on Friday.\n\nWarm regards,\nRiya Mehta\nClient Relationship Manager',
  },
]

function makeSnippet(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean
}

export function buildShahAagamInternalMailDataset({
  shahMailbox,
  colleagueMailboxesByEmail = {},
} = {}) {
  if (!shahMailbox?.id || !shahMailbox?.user_id || !shahMailbox?.email_address) {
    throw new Error('Active Shah Aagam internal mailbox (id, user_id, email_address) is required.')
  }

  const messages = []
  const mailboxItems = []
  const deliveries = []
  const threads = []

  for (const item of RAW_INTERNAL_THREADS) {
    const colleagueDef = SHAH_AAGAM_COLLEAGUES[item.colleagueKey]
    if (!colleagueDef) {
      throw new Error(`Unknown colleague key: ${item.colleagueKey}`)
    }
    const colleagueMailbox = colleagueMailboxesByEmail[colleagueDef.email.toLowerCase()]
    if (!colleagueMailbox?.id || !colleagueMailbox?.user_id || !colleagueMailbox?.email_address) {
      throw new Error(`Active internal mailbox for ${colleagueDef.full_name} (${colleagueDef.email}) is required.`)
    }
    if (shahMailbox.status && shahMailbox.status !== 'active') {
      throw new Error(`Shah Aagam mailbox must be active (found ${shahMailbox.status}).`)
    }
    if (colleagueMailbox.status && colleagueMailbox.status !== 'active') {
      throw new Error(`Colleague mailbox ${colleagueMailbox.email_address} must be active (found ${colleagueMailbox.status}).`)
    }

    const threadId = buildDeterministicDemoUuid(`thread:${item.monthKey}:${item.subject}`)
    const msg1Id = buildDeterministicDemoUuid(`msg:${item.monthKey}:1:shah-to-${item.colleagueKey}`)
    const msg2Id = buildDeterministicDemoUuid(`msg:${item.monthKey}:2:${item.colleagueKey}-to-shah`)

    const sentAt1 = toAsiaKolkataIso(item.sentDate, '10:30:00')
    const sentAt2 = toAsiaKolkataIso(item.replyDate, '14:15:00')

    const msg1Body = item.initialBody
    const msg2Body = item.replyBody
    const replySubject = `Re: ${item.subject}`

    threads.push({
      month: item.month,
      monthKey: item.monthKey,
      thread_id: threadId,
      subject: item.subject,
      colleague_email: colleagueMailbox.email_address,
      colleague_name: colleagueMailbox.display_name || colleagueDef.full_name,
      sent_at: sentAt1,
      reply_at: sentAt2,
    })

    messages.push(
      {
        id: msg1Id,
        thread_id: threadId,
        parent_message_id: null,
        sender_mailbox_id: shahMailbox.id,
        sender_user_id: shahMailbox.user_id,
        from_name: shahMailbox.display_name || SHAH_AAGAM_EMPLOYEE.full_name,
        from_email: shahMailbox.email_address.toLowerCase(),
        to_emails: [colleagueMailbox.email_address.toLowerCase()],
        cc_emails: [],
        subject: item.subject,
        snippet: makeSnippet(msg1Body),
        body_text: msg1Body,
        body_html: null,
        raw_size_bytes: Buffer.byteLength(msg1Body, 'utf8'),
        source_channel: 'internal',
        external_provider_event_id: null,
        status: 'sent',
        is_draft: false,
        sent_at: sentAt1,
        created_at: sentAt1,
      },
      {
        id: msg2Id,
        thread_id: threadId,
        parent_message_id: msg1Id,
        sender_mailbox_id: colleagueMailbox.id,
        sender_user_id: colleagueMailbox.user_id,
        from_name: colleagueMailbox.display_name || colleagueDef.full_name,
        from_email: colleagueMailbox.email_address.toLowerCase(),
        to_emails: [shahMailbox.email_address.toLowerCase()],
        cc_emails: [],
        subject: replySubject,
        snippet: makeSnippet(msg2Body),
        body_text: msg2Body,
        body_html: null,
        raw_size_bytes: Buffer.byteLength(msg2Body, 'utf8'),
        source_channel: 'internal',
        external_provider_event_id: null,
        status: 'sent',
        is_draft: false,
        sent_at: sentAt2,
        created_at: sentAt2,
      }
    )

    // Message 1: Sender's Sent item (Shah Aagam) + Recipient's Inbox item (Colleague)
    mailboxItems.push(
      {
        id: buildDeterministicDemoUuid(`item:${item.monthKey}:1:sender`),
        mailbox_id: shahMailbox.id,
        message_id: msg1Id,
        folder: 'Sent',
        recipient_role: 'sender',
        is_unread: false,
        is_starred: false,
        is_archived: false,
        created_at: sentAt1,
      },
      {
        id: buildDeterministicDemoUuid(`item:${item.monthKey}:1:recipient`),
        mailbox_id: colleagueMailbox.id,
        message_id: msg1Id,
        folder: 'Inbox',
        recipient_role: 'to',
        is_unread: false,
        is_starred: false,
        is_archived: false,
        created_at: sentAt1,
      },
      // Message 2: Sender's Sent item (Colleague) + Recipient's Inbox item (Shah Aagam)
      {
        id: buildDeterministicDemoUuid(`item:${item.monthKey}:2:sender`),
        mailbox_id: colleagueMailbox.id,
        message_id: msg2Id,
        folder: 'Sent',
        recipient_role: 'sender',
        is_unread: false,
        is_starred: false,
        is_archived: false,
        created_at: sentAt2,
      },
      {
        id: buildDeterministicDemoUuid(`item:${item.monthKey}:2:recipient`),
        mailbox_id: shahMailbox.id,
        message_id: msg2Id,
        folder: 'Inbox',
        recipient_role: 'to',
        is_unread: false,
        is_starred: item.month === 6 || item.month === 12,
        is_archived: false,
        created_at: sentAt2,
      }
    )

    deliveries.push(
      {
        id: buildDeterministicDemoUuid(`delivery:${item.monthKey}:1`),
        message_id: msg1Id,
        recipient_mailbox_id: colleagueMailbox.id,
        recipient_email: colleagueMailbox.email_address.toLowerCase(),
        delivery_scope: 'internal',
        delivery_channel: 'internal_portal',
        idempotency_key: `demo-shah-aagam-2026:${item.monthKey}:1:${colleagueMailbox.email_address.toLowerCase()}`,
        status: 'sent',
        attempts: 1,
        provider_message_id: null,
        delivered_at: sentAt1,
        created_at: sentAt1,
      },
      {
        id: buildDeterministicDemoUuid(`delivery:${item.monthKey}:2`),
        message_id: msg2Id,
        recipient_mailbox_id: shahMailbox.id,
        recipient_email: shahMailbox.email_address.toLowerCase(),
        delivery_scope: 'internal',
        delivery_channel: 'internal_portal',
        idempotency_key: `demo-shah-aagam-2026:${item.monthKey}:2:${shahMailbox.email_address.toLowerCase()}`,
        status: 'sent',
        attempts: 1,
        provider_message_id: null,
        delivered_at: sentAt2,
        created_at: sentAt2,
      }
    )
  }

  return {
    shahMailbox,
    threads,
    messages,
    mailboxItems,
    deliveries,
  }
}

export async function seedShahAagamDemo(db, { dryRun = false } = {}) {
  if (!db) throw new Error('Database client is required.')

  // Safety check: report if Shah Aagam was mistakenly stored in public.clients (do not silently delete)
  const { data: conflictingClients, error: clientCheckErr } = await db
    .from('clients')
    .select('id, client_code, name, email, is_demo')
    .ilike('email', SHAH_AAGAM_EMPLOYEE.email)
  if (clientCheckErr) {
    throw new Error(`Failed to verify clients table isolation: ${clientCheckErr.message}`)
  }
  if (Array.isArray(conflictingClients) && conflictingClients.length > 0) {
    throw new Error(
      `Found existing client record(s) for ${SHAH_AAGAM_EMPLOYEE.email} (${conflictingClients.map((c) => c.id).join(', ')}). Reconcile before seeding Shah Aagam as an employee.`
    )
  }

  const targetEmails = [
    SHAH_AAGAM_EMPLOYEE.email,
    ...Object.values(SHAH_AAGAM_COLLEAGUES).map((c) => c.email),
  ]

  const [{ data: users, error: uErr }, { data: mailboxes, error: mbErr }] = await Promise.all([
    db
      .from('users')
      .select('id, email, full_name, role, job_title, is_active')
      .in('email', targetEmails),
    db
      .from('internal_mailboxes')
      .select('id, user_id, display_name, account_type, email_address, status')
      .in('email_address', targetEmails),
  ])

  if (uErr) throw new Error(`Failed to look up existing employee accounts: ${uErr.message}`)
  if (mbErr) throw new Error(`Failed to look up existing internal mailboxes: ${mbErr.message}`)

  const userByEmail = new Map((users || []).map((u) => [String(u.email).toLowerCase(), u]))
  const mailboxByEmail = new Map((mailboxes || []).map((m) => [String(m.email_address).toLowerCase(), m]))

  const shahUser = userByEmail.get(SHAH_AAGAM_EMPLOYEE.email)
  if (!shahUser) {
    throw new Error(`Existing employee account ${SHAH_AAGAM_EMPLOYEE.email} was not found in public.users.`)
  }
  if (shahUser.role !== 'employee' || !shahUser.is_active) {
    throw new Error(`Employee account ${SHAH_AAGAM_EMPLOYEE.email} must be an active employee (role=${shahUser.role}, is_active=${shahUser.is_active}).`)
  }

  const shahMailbox = mailboxByEmail.get(SHAH_AAGAM_EMPLOYEE.email)
  if (!shahMailbox || shahMailbox.status !== 'active' || shahMailbox.user_id !== shahUser.id) {
    throw new Error(`Active internal mailbox for ${SHAH_AAGAM_EMPLOYEE.email} was not found.`)
  }

  const colleagueMailboxesByEmail = {}
  for (const col of Object.values(SHAH_AAGAM_COLLEAGUES)) {
    const u = userByEmail.get(col.email)
    const mb = mailboxByEmail.get(col.email)
    if (!u || !u.is_active || !mb || mb.status !== 'active' || mb.user_id !== u.id) {
      throw new Error(`Active employee account & internal mailbox required for ${col.full_name} (${col.email}).`)
    }
    colleagueMailboxesByEmail[col.email] = mb
  }

  const dataset = buildShahAagamInternalMailDataset({
    shahMailbox,
    colleagueMailboxesByEmail,
  })

  if (dryRun) {
    return {
      dry_run: true,
      shah_user_id: shahUser.id,
      shah_mailbox_id: shahMailbox.id,
      threads_count: dataset.threads.length,
      messages_count: dataset.messages.length,
      mailbox_items_count: dataset.mailboxItems.length,
      deliveries_count: dataset.deliveries.length,
      dataset,
    }
  }

  const { error: msgErr } = await db
    .from('mail_messages')
    .upsert(dataset.messages, { onConflict: 'id' })
  if (msgErr) throw new Error(`Failed to upsert internal mail messages: ${msgErr.message}`)

  const { error: itemErr } = await db
    .from('mail_mailbox_items')
    .upsert(dataset.mailboxItems, { onConflict: 'id' })
  if (itemErr) throw new Error(`Failed to upsert internal mailbox items: ${itemErr.message}`)

  const { error: delErr } = await db
    .from('mail_deliveries')
    .upsert(dataset.deliveries, { onConflict: 'id' })
  if (delErr) throw new Error(`Failed to upsert internal mail deliveries: ${delErr.message}`)

  return {
    dry_run: false,
    shah_user_id: shahUser.id,
    shah_mailbox_id: shahMailbox.id,
    threads_count: dataset.threads.length,
    messages_count: dataset.messages.length,
    mailbox_items_count: dataset.mailboxItems.length,
    deliveries_count: dataset.deliveries.length,
  }
}
