import crypto from 'node:crypto'

export const ADMIN_MAIL_TIMEZONE = 'Asia/Kolkata'
export const ADMIN_MAIL_OFFSET = '+05:30'
export const ADMIN_ACCOUNT_EMAIL = 'admin@tejaskpai.com'
const DEFAULT_QUOTA_BYTES = 5368709120

function buildDeterministicUuid(seedKey) {
  const hash = crypto
    .createHash('sha256')
    .update(`northstar-admin-project-mail:${seedKey}`)
    .digest('hex')
  const p1 = hash.slice(0, 8)
  const p2 = hash.slice(8, 12)
  const p3 = `4${hash.slice(13, 16)}`
  const v = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16)
  const p4 = `${v}${hash.slice(17, 20)}`
  const p5 = hash.slice(20, 32)
  return `${p1}-${p2}-${p3}-${p4}-${p5}`
}

function toIstIso(dateStr, timeStr) {
  const iso = `${dateStr}T${timeStr}${ADMIN_MAIL_OFFSET}`
  if (Number.isNaN(new Date(iso).getTime())) {
    throw new Error(`Invalid Asia/Kolkata timestamp: ${iso}`)
  }
  return iso
}

function makeSnippet(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  return clean.length > 140 ? `${clean.slice(0, 137)}...` : clean
}

/**
 * 16 threads across Jan 2026 - Dec 2026 covering ALL 8 active employees and ALL 16 portal projects,
 * including 8 explicit "REDO / Revision" multi-turn conversations (3 messages) and 8 review threads (2 messages).
 */
const RAW_ADMIN_PROJECT_THREADS = [
  {
    key: '2026-01-riya-prj1005',
    monthKey: '2026-01',
    employeeEmail: 'riya.mehta@tejaskpai.com',
    projectName: 'Enterprise Client Onboarding & Escalation Matrix',
    isRedo: false,
    subject: 'Enterprise Client Onboarding & Escalation Matrix — Aurelia FinTech Q1 Kickoff',
    turns: [
      {
        from: 'admin',
        date: '2026-01-12',
        time: '10:15:00',
        body:
          'Hi Riya,\n\nWe are kicking off the Enterprise Client Onboarding & Escalation Matrix project for Aurelia FinTech Canada. Please share the drafted bilingual kickoff checklist and Tier-1 to Tier-3 escalation SLA windows before Friday’s steering call.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-01-13',
        time: '15:10:00',
        body:
          'Hi Admin,\n\nI finalized the Aurelia FinTech kickoff checklist and mapped Tier-1 (<4h), Tier-2 (<12h), and Tier-3 (<24h) escalation contacts across Montreal and Toronto teams. Everything is ready for Friday’s steering call.\n\nBest regards,\nRiya Mehta\nClient Relationship Manager',
      },
    ],
  },
  {
    key: '2026-02-aarav-prj1013-redo',
    monthKey: '2026-02',
    employeeEmail: 'aarav.joshi@tejaskpai.com',
    projectName: 'Unified Leads-to-Clients Intake Requirements Spec',
    isRedo: true,
    subject: '[REDO Required] Unified Leads-to-Clients Intake Spec — Duplicate Email Edge Cases',
    turns: [
      {
        from: 'employee',
        date: '2026-02-09',
        time: '10:30:00',
        body:
          'Hi Admin,\n\nPlease review v1 of the Unified Leads-to-Clients Intake Requirements Spec for Redwood Manufacturing Co., covering initial pipeline stages and client conversion fields.\n\nRegards,\nAarav Joshi\nBusiness Analyst',
      },
      {
        from: 'admin',
        date: '2026-02-10',
        time: '11:45:00',
        body:
          'Hi Aarav,\n\nThanks for v1, however Section 3 needs a redo before engineering starts:\n1. Clarify duplicate detection across both primary `email` and `alternative_email` fields.\n2. Document how `legacy_lead_id` preserves audit history without creating duplicate client rows.\n\nPlease redo Section 3 and resend v2 for sign-off.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-02-11',
        time: '16:20:00',
        body:
          'Hi Admin,\n\nI completed the redo for Section 3 in v2: added case-insensitive unique matching rules across primary and alternative emails plus the `lead_to_client_migration_map` trace rule. Ready for final sign-off.\n\nBest,\nAarav Joshi\nBusiness Analyst',
      },
    ],
  },
  {
    key: '2026-03-kunal-prj1007',
    monthKey: '2026-03',
    employeeEmail: 'kunal.desai@tejaskpai.com',
    projectName: 'Multi-Branch ERP Rollout & Milestone Governance',
    isRedo: false,
    subject: 'Multi-Branch ERP Rollout & Milestone Governance — March Branch Cutover Plan',
    turns: [
      {
        from: 'employee',
        date: '2026-03-10',
        time: '11:00:00',
        body:
          'Hi Admin,\n\nSilverline Retail Group approved the March branch cutover window for Calgary and Edmonton stores. I have locked weekly PMO governance checkpoints and dependency gates.\n\nRegards,\nKunal Desai\nProject Manager',
      },
      {
        from: 'admin',
        date: '2026-03-11',
        time: '14:40:00',
        body:
          'Hi Kunal,\n\nApproved—please keep weekly milestone variance reports updated in the project tracker and escalate early if any warehouse integration slips.\n\nRegards,\nAdmin',
      },
    ],
  },
  {
    key: '2026-04-dev-prj1009-redo',
    monthKey: '2026-04',
    employeeEmail: 'dev.patel@tejaskpai.com',
    projectName: 'Telemetry Dashboard API & Query Optimization',
    isRedo: true,
    subject: '[REDO Required] Telemetry Dashboard API — Rework Slow Date Filter Queries',
    turns: [
      {
        from: 'employee',
        date: '2026-04-13',
        time: '10:00:00',
        body:
          'Hi Admin,\n\nInitial staging telemetry endpoints for Veridian Energy Analytics are deployed, showing ~420 ms average latency under multi-widget filtering.\n\nRegards,\nDev Patel\nSoftware Developer',
      },
      {
        from: 'admin',
        date: '2026-04-14',
        time: '12:15:00',
        body:
          'Hi Dev,\n\n420 ms is still above our 150 ms SLA target. Please redo the summary endpoint batching and rework the PostgreSQL index on `(client_id, deadline, assigned_date)` so concurrent dashboard filters stay under 120 ms.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-04-15',
        time: '17:05:00',
        body:
          'Hi Admin,\n\nRedo completed: consolidated duplicate widget queries into one batched payload and added the composite index. Staging p95 response time is now 94 ms.\n\nBest regards,\nDev Patel\nSoftware Developer',
      },
    ],
  },
  {
    key: '2026-05-nisha-prj1012-redo',
    monthKey: '2026-05',
    employeeEmail: 'nisha.shah@tejaskpai.com',
    projectName: 'CSV/Excel Export & Role Isolation Audit',
    isRedo: true,
    subject: '[REDO Required] CSV/Excel Export & Role Isolation Audit — Re-Test ISO Dates',
    turns: [
      {
        from: 'employee',
        date: '2026-05-11',
        time: '10:45:00',
        body:
          'Hi Admin,\n\nCompleted first QA pass on Cedarcrest Medical Labs export templates and employee access routes.\n\nRegards,\nNisha Shah\nQuality Assurance Engineer',
      },
      {
        from: 'admin',
        date: '2026-05-12',
        time: '13:20:00',
        body:
          'Hi Nisha,\n\nOne gap was spotted on client CSV dates shifting across IST vs EST timezones. Please redo the export formatting test matrix using UTC/Asia-Kolkata midnight checks and re-verify employee cross-client isolation.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-05-13',
        time: '16:30:00',
        body:
          'Hi Admin,\n\nRedo complete—re-ran all 36 CSV/Excel export timezone assertions and RBAC isolation checks. Zero off-by-one dates remain and unauthorized cross-client routes return 403/empty consistently.\n\nBest,\nNisha Shah\nQuality Assurance Engineer',
      },
    ],
  },
  {
    key: '2026-06-adam-prj1001',
    monthKey: '2026-06',
    employeeEmail: 'adam@tejaskpai.com',
    projectName: 'Employee Onboarding & HR Compliance Portal',
    isRedo: false,
    subject: 'Employee Onboarding & HR Compliance Portal — Clinic Rollout Progress',
    turns: [
      {
        from: 'admin',
        date: '2026-06-15',
        time: '10:20:00',
        body:
          'Hi Adam,\n\nCan you confirm the current progress on Northbridge Health Systems’ clinic onboarding templates and whether HR compliance acknowledgments are ready for pilot clinics?\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-06-16',
        time: '14:55:00',
        body:
          'Hi Admin,\n\nAll six regional clinic onboarding templates and mandatory policy acknowledgment steps are configured cleanly, and pilot HR coordinators are already testing live sign-offs.\n\nThanks,\nAdam\nHR',
      },
    ],
  },
  {
    key: '2026-07-eve-prj1003-redo',
    monthKey: '2026-07',
    employeeEmail: 'eve@tejaskpai.com',
    projectName: 'Annual Account Renewal & SLA Playbook',
    isRedo: true,
    subject: '[REDO Required] Annual Account Renewal & SLA Playbook — Cold-Chain Escalations',
    turns: [
      {
        from: 'employee',
        date: '2026-07-13',
        time: '11:15:00',
        body:
          'Hi Admin,\n\nSharing the initial Annual Account Renewal & SLA Playbook draft for Boreal Timber & Logistics ahead of our renewal call.\n\nBest,\nEve Patel\nAccount Specialist',
      },
      {
        from: 'admin',
        date: '2026-07-14',
        time: '15:00:00',
        body:
          'Hi Eve,\n\nGood commercial structure, but please redo the SLA response table on page 4 so refrigerated/cold-chain freight alerts have a 2-hour dispatch SLA instead of the standard 12-hour window.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-07-15',
        time: '16:45:00',
        body:
          'Hi Admin,\n\nI redid page 4 with dedicated Priority-1 cold-chain 2-hour escalation SLAs and confirmed regional Pacific depot leads agree with the revised tiers.\n\nBest regards,\nEve Patel\nAccount Specialist',
      },
    ],
  },
  {
    key: '2026-08-dev-prj1010',
    monthKey: '2026-08',
    employeeEmail: 'dev.patel@tejaskpai.com',
    projectName: 'Signed Document Vault & Rate-Limit Hardening',
    isRedo: false,
    subject: 'Signed Document Vault & Rate-Limit Hardening — Security Sign-Off',
    turns: [
      {
        from: 'employee',
        date: '2026-08-10',
        time: '10:50:00',
        body:
          'Hi Admin,\n\nVeridian Energy Analytics’ Signed Document Vault passed staging security review—every download generates a 60-second short-lived signed URL after server-side project authorization and rate-limit checks.\n\nRegards,\nDev Patel\nSoftware Developer',
      },
      {
        from: 'admin',
        date: '2026-08-11',
        time: '14:15:00',
        body:
          'Hi Dev,\n\nGreat work—let us finalize the penetration test summary and mark the security milestone ready for client delivery.\n\nRegards,\nAdmin',
      },
    ],
  },
  {
    key: '2026-09-shah-prj1015-redo',
    monthKey: '2026-09',
    employeeEmail: 'shah.aagam@tejaskpai.com',
    projectName: 'Cross-Team Milestone Tracker & Standup Cadence',
    isRedo: true,
    subject: '[REDO Required] Harborview Milestone Tracker — Reorganize Port Dependencies',
    turns: [
      {
        from: 'employee',
        date: '2026-09-14',
        time: '10:25:00',
        body:
          'Hi Admin,\n\nAttached is the first draft of the Cross-Team Milestone Tracker for Harborview Maritime Freight covering Victoria dockside onboarding.\n\nRegards,\nShah Aagam\nProject Coordinator',
      },
      {
        from: 'admin',
        date: '2026-09-15',
        time: '12:30:00',
        body:
          'Hi Shah Aagam,\n\nPlease redo the milestone tracker layout to group dependencies strictly by team owner (Engineering, QA, Client Ops) with explicit target dates so standup blockers stand out immediately.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-09-16',
        time: '16:05:00',
        body:
          'Hi Admin,\n\nCompleted the redo: the tracker is now grouped by team owner with traffic-light blocker status and target dates, and we reviewed it smoothly in today’s standup.\n\nBest regards,\nShah Aagam\nProject Coordinator',
      },
    ],
  },
  {
    key: '2026-10-aarav-prj1014-redo',
    monthKey: '2026-10',
    employeeEmail: 'aarav.joshi@tejaskpai.com',
    projectName: 'SLA Turnaround & KPI Data Dictionary',
    isRedo: true,
    subject: '[REDO Required] SLA Turnaround & KPI Data Dictionary — Exclude Cancelled Tasks',
    turns: [
      {
        from: 'employee',
        date: '2026-10-12',
        time: '11:05:00',
        body:
          'Hi Admin,\n\nHere is the draft SLA Turnaround & KPI Data Dictionary for Redwood Manufacturing Co.’s Q4 reporting sheets.\n\nRegards,\nAarav Joshi\nBusiness Analyst',
      },
      {
        from: 'admin',
        date: '2026-10-13',
        time: '14:20:00',
        body:
          'Hi Aarav,\n\nLook closely at the average turnaround denominator: it currently includes cancelled follow-ups. Please redo the formula definitions to exclude `Cancelled` items and weekend non-business hours.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-10-14',
        time: '17:00:00',
        body:
          'Hi Admin,\n\nRedo completed—updated the KPI Data Dictionary formulas to exclude `Cancelled` tasks and restrict SLA turnaround calculations to Mon–Fri business days.\n\nThanks,\nAarav Joshi\nBusiness Analyst',
      },
    ],
  },
  {
    key: '2026-11-adam-prj1002-redo',
    monthKey: '2026-11',
    employeeEmail: 'adam@tejaskpai.com',
    projectName: 'Payroll Sync & Leave Approval Workflow',
    isRedo: true,
    subject: '[REDO Required] Payroll Sync & Leave Workflow — Redo Overtime Rounding Rules',
    turns: [
      {
        from: 'employee',
        date: '2026-11-09',
        time: '10:35:00',
        body:
          'Hi Admin,\n\nUploaded the November payroll sync test sheet and leave approval workflow for Northbridge Health Systems.\n\nRegards,\nAdam\nHR',
      },
      {
        from: 'admin',
        date: '2026-11-10',
        time: '13:45:00',
        body:
          'Hi Adam,\n\nNorthbridge’s HR director flagged that half-hour overtime increments are rounding down instead of to the nearest 15 minutes. Please redo the rounding rule and resend the verification sheet.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-11-11',
        time: '15:50:00',
        body:
          'Hi Admin,\n\nRedo done—updated overtime calculations to round cleanly to the nearest 15 minutes and re-verified across all six branches with matching payroll totals.\n\nRegards,\nAdam\nHR',
      },
    ],
  },
  {
    key: '2026-11-kunal-prj1008',
    monthKey: '2026-11',
    employeeEmail: 'kunal.desai@tejaskpai.com',
    projectName: 'Q1 Sprint Capacity & Risk Register Setup',
    isRedo: false,
    subject: 'Q1 Sprint Capacity & Risk Register Setup — PMO Allocation Buffers',
    turns: [
      {
        from: 'employee',
        date: '2026-11-18',
        time: '11:20:00',
        body:
          'Hi Admin,\n\nPrepared the Q1 Sprint Capacity & Risk Register for Silverline Retail Group with a 15% regression buffer for engineering and QA.\n\nRegards,\nKunal Desai\nProject Manager',
      },
      {
        from: 'admin',
        date: '2026-11-19',
        time: '15:10:00',
        body:
          'Hi Kunal,\n\nLooks solid—present the capacity table in next week’s steering committee and finalize sign-off.\n\nRegards,\nAdmin',
      },
    ],
  },
  {
    key: '2026-12-eve-prj1004',
    monthKey: '2026-12',
    employeeEmail: 'eve@tejaskpai.com',
    projectName: 'Executive QBR & Utilization Reporting Pack',
    isRedo: false,
    subject: 'Executive QBR & Utilization Reporting Pack — Year-End Telemetry Data',
    turns: [
      {
        from: 'admin',
        date: '2026-12-03',
        time: '10:15:00',
        body:
          'Hi Eve,\n\nPlease make sure Q4 fulfillment telemetry and SLA compliance charts are included in Boreal Timber & Logistics’ QBR deck ahead of January.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-12-04',
        time: '14:30:00',
        body:
          'Hi Admin,\n\nIncluded all Q4 telemetry trends and year-over-year fulfillment benchmarks in the QBR slide pack.\n\nBest,\nEve Patel\nAccount Specialist',
      },
    ],
  },
  {
    key: '2026-12-riya-prj1006-redo',
    monthKey: '2026-12',
    employeeEmail: 'riya.mehta@tejaskpai.com',
    projectName: '2027 Strategic Account Retention Roadmap',
    isRedo: true,
    subject: '[REDO Required] 2027 Account Retention Roadmap — Add Sponsor Cadence & Metrics',
    turns: [
      {
        from: 'employee',
        date: '2026-12-08',
        time: '10:40:00',
        body:
          'Hi Admin,\n\nSharing the initial 2027 Strategic Account Retention Roadmap for Aurelia FinTech Canada.\n\nBest,\nRiya Mehta\nClient Relationship Manager',
      },
      {
        from: 'admin',
        date: '2026-12-09',
        time: '12:50:00',
        body:
          'Hi Riya,\n\nPlease redo the Q1–Q2 expansion summary to include quarterly executive sponsor touchpoint dates and measurable renewal NPS targets.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-12-10',
        time: '16:15:00',
        body:
          'Hi Admin,\n\nCompleted the redo—added quarterly executive sponsor review dates, adoption KPIs, and target NPS checkpoints to the 2027 roadmap.\n\nWarm regards,\nRiya Mehta\nClient Relationship Manager',
      },
    ],
  },
  {
    key: '2026-12-nisha-prj1011',
    monthKey: '2026-12',
    employeeEmail: 'nisha.shah@tejaskpai.com',
    projectName: 'End-to-End Regression Suite & UAT Sign-Off',
    isRedo: false,
    subject: 'End-to-End Regression Suite & UAT Sign-Off — December Release Status',
    turns: [
      {
        from: 'employee',
        date: '2026-12-14',
        time: '11:30:00',
        body:
          'Hi Admin,\n\nAll 48 desktop regression scenarios for Cedarcrest Medical Labs passed; running final mobile viewport modal checks today.\n\nBest,\nNisha Shah\nQuality Assurance Engineer',
      },
      {
        from: 'admin',
        date: '2026-12-15',
        time: '15:25:00',
        body:
          'Hi Nisha,\n\nGreat progress—upload the signed UAT matrix once the mobile viewport pass completes.\n\nRegards,\nAdmin',
      },
    ],
  },
  {
    key: '2026-12-shah-prj1016',
    monthKey: '2026-12',
    employeeEmail: 'shah.aagam@tejaskpai.com',
    projectName: 'Client Documentation & Follow-Up Handover Kit',
    isRedo: false,
    subject: 'Client Documentation & Follow-Up Handover Kit — Final Checklist Update',
    turns: [
      {
        from: 'admin',
        date: '2026-12-21',
        time: '10:30:00',
        body:
          'Hi Shah Aagam,\n\nBefore year-end wrap-up, please share the status of Harborview Maritime Freight’s Handover Kit and whether Victoria dispatchers confirmed the support directory.\n\nRegards,\nAdmin',
      },
      {
        from: 'employee',
        date: '2026-12-22',
        time: '14:45:00',
        unreadForRecipient: true,
        body:
          'Hi Admin,\n\nI sent the updated handover checklist to Harborview yesterday and followed up with Liam Mercer for the final Victoria dispatcher contact list. As soon as it arrives, I will close out the kit.\n\nWarm regards,\nShah Aagam\nProject Coordinator',
      },
    ],
  },
]

export function buildAdminProjectConversationsDataset({
  adminMailbox,
  employeeMailboxesByEmail = {},
} = {}) {
  if (!adminMailbox?.id || !adminMailbox?.user_id || !adminMailbox?.email_address) {
    throw new Error('Active Admin internal mailbox (id, user_id, email_address) is required.')
  }

  const messages = []
  const mailboxItems = []
  const deliveries = []
  const threads = []

  for (const threadDef of RAW_ADMIN_PROJECT_THREADS) {
    const empMb = employeeMailboxesByEmail[threadDef.employeeEmail.toLowerCase()]
    if (!empMb?.id || !empMb?.user_id || !empMb?.email_address) {
      throw new Error(`Active internal mailbox required for ${threadDef.employeeEmail}`)
    }

    const threadId = buildDeterministicUuid(`thread:${threadDef.key}`)
    let prevMessageId = null

    threadDef.turns.forEach((turn, idx) => {
      const senderMb = turn.from === 'admin' ? adminMailbox : empMb
      const recipientMb = turn.from === 'admin' ? empMb : adminMailbox
      const msgId = buildDeterministicUuid(`msg:${threadDef.key}:turn-${idx + 1}`)
      const sentAt = toIstIso(turn.date, turn.time)
      const subject = idx === 0 ? threadDef.subject : `Re: ${threadDef.subject}`

      messages.push({
        id: msgId,
        thread_id: threadId,
        parent_message_id: prevMessageId,
        sender_mailbox_id: senderMb.id,
        sender_user_id: senderMb.user_id,
        from_name: senderMb.display_name || (turn.from === 'admin' ? 'Admin' : threadDef.employeeEmail),
        from_email: senderMb.email_address.toLowerCase(),
        to_emails: [recipientMb.email_address.toLowerCase()],
        cc_emails: [],
        subject,
        snippet: makeSnippet(turn.body),
        body_text: turn.body,
        body_html: null,
        raw_size_bytes: Buffer.byteLength(turn.body, 'utf8'),
        source_channel: 'internal',
        external_provider_event_id: null,
        status: 'sent',
        is_draft: false,
        sent_at: sentAt,
        created_at: sentAt,
      })

      mailboxItems.push(
        {
          id: buildDeterministicUuid(`item:${threadDef.key}:turn-${idx + 1}:sender`),
          mailbox_id: senderMb.id,
          message_id: msgId,
          folder: 'Sent',
          recipient_role: 'sender',
          is_unread: false,
          is_starred: false,
          is_archived: false,
          created_at: sentAt,
        },
        {
          id: buildDeterministicUuid(`item:${threadDef.key}:turn-${idx + 1}:recipient`),
          mailbox_id: recipientMb.id,
          message_id: msgId,
          folder: 'Inbox',
          recipient_role: 'to',
          is_unread: Boolean(turn.unreadForRecipient),
          is_starred: Boolean(threadDef.isRedo && idx === 1),
          is_archived: false,
          created_at: sentAt,
        }
      )

      deliveries.push({
        id: buildDeterministicUuid(`delivery:${threadDef.key}:turn-${idx + 1}`),
        message_id: msgId,
        recipient_mailbox_id: recipientMb.id,
        recipient_email: recipientMb.email_address.toLowerCase(),
        delivery_scope: 'internal',
        delivery_channel: 'internal_portal',
        idempotency_key: `seed-admin-proj-2026:${threadDef.key}:t${idx + 1}:${recipientMb.email_address.toLowerCase()}`,
        status: 'sent',
        attempts: 1,
        provider_message_id: null,
        delivered_at: sentAt,
        created_at: sentAt,
      })

      prevMessageId = msgId
    })

    threads.push({
      key: threadDef.key,
      monthKey: threadDef.monthKey,
      employeeEmail: threadDef.employeeEmail,
      projectName: threadDef.projectName,
      isRedo: threadDef.isRedo,
      subject: threadDef.subject,
      turnCount: threadDef.turns.length,
    })
  }

  return {
    adminMailbox,
    threads,
    messages,
    mailboxItems,
    deliveries,
  }
}

export async function seedAdminEmployeeProjectMail(db, { dryRun = false } = {}) {
  if (!db) throw new Error('Database client is required.')

  const [{ data: users, error: uErr }, { data: mailboxes, error: mbErr }] = await Promise.all([
    db.from('users').select('id, email, full_name, role, job_title, is_active'),
    db.from('internal_mailboxes').select('id, user_id, display_name, account_type, email_address, status, quota_bytes'),
  ])
  if (uErr) throw new Error(`Failed to load portal users: ${uErr.message}`)
  if (mbErr) throw new Error(`Failed to load internal mailboxes: ${mbErr.message}`)

  const adminUser =
    (users || []).find((u) => u.role === 'admin' && u.is_active && String(u.email).toLowerCase() === ADMIN_ACCOUNT_EMAIL) ||
    (users || []).find((u) => u.role === 'admin' && u.is_active)
  if (!adminUser) {
    throw new Error('An active Admin account is required in public.users.')
  }

  let adminMailbox =
    (mailboxes || []).find((m) => m.user_id === adminUser.id) ||
    (mailboxes || []).find((m) => String(m.email_address).toLowerCase() === ADMIN_ACCOUNT_EMAIL) ||
    null

  let adminMailboxProvisioned = false
  if (!adminMailbox) {
    if (dryRun) {
      adminMailbox = {
        id: buildDeterministicUuid('preview-admin-mailbox'),
        user_id: adminUser.id,
        display_name: adminUser.full_name || 'Admin',
        account_type: 'admin',
        local_part: 'admin',
        domain: 'tejaskpai.com',
        email_address: ADMIN_ACCOUNT_EMAIL,
        status: 'active',
        quota_bytes: DEFAULT_QUOTA_BYTES,
      }
    } else {
      const { data: createdMb, error: createMbErr } = await db
        .from('internal_mailboxes')
        .insert({
          user_id: adminUser.id,
          display_name: adminUser.full_name || 'Admin',
          account_type: 'admin',
          local_part: 'admin',
          domain: 'tejaskpai.com',
          email_address: ADMIN_ACCOUNT_EMAIL,
          status: 'active',
          quota_bytes: DEFAULT_QUOTA_BYTES,
          provisioned_by: adminUser.id,
        })
        .select('id, user_id, display_name, account_type, email_address, status, quota_bytes')
        .single()
      if (createMbErr) {
        throw new Error(`Failed to provision admin mailbox (${ADMIN_ACCOUNT_EMAIL}): ${createMbErr.message}`)
      }
      adminMailbox = createdMb
      adminMailboxProvisioned = true
    }
  } else if (adminMailbox.status !== 'active') {
    throw new Error(`Admin mailbox ${adminMailbox.email_address} is ${adminMailbox.status}; must be active.`)
  }

  const mailboxByEmail = new Map((mailboxes || []).map((m) => [String(m.email_address).toLowerCase(), m]))
  const activeEmployees = (users || []).filter((u) => u.role === 'employee' && u.is_active)
  const employeeMailboxesByEmail = {}

  for (const emp of activeEmployees) {
    const mb =
      mailboxByEmail.get(String(emp.email).toLowerCase()) ||
      (mailboxes || []).find((m) => m.user_id === emp.id)
    if (!mb || mb.status !== 'active') {
      throw new Error(`Active internal mailbox required for employee ${emp.full_name} (${emp.email}).`)
    }
    employeeMailboxesByEmail[String(emp.email).toLowerCase()] = mb
  }

  const dataset = buildAdminProjectConversationsDataset({
    adminMailbox,
    employeeMailboxesByEmail,
  })

  if (dryRun) {
    return {
      dry_run: true,
      admin_mailbox_id: adminMailbox.id,
      admin_mailbox_email: adminMailbox.email_address,
      threads_count: dataset.threads.length,
      redo_threads_count: dataset.threads.filter((t) => t.isRedo).length,
      messages_count: dataset.messages.length,
      mailbox_items_count: dataset.mailboxItems.length,
      deliveries_count: dataset.deliveries.length,
      dataset,
    }
  }

  const { error: msgErr } = await db.from('mail_messages').upsert(dataset.messages, { onConflict: 'id' })
  if (msgErr) throw new Error(`Failed to upsert admin project messages: ${msgErr.message}`)

  const { error: itemErr } = await db.from('mail_mailbox_items').upsert(dataset.mailboxItems, { onConflict: 'id' })
  if (itemErr) throw new Error(`Failed to upsert admin project mailbox items: ${itemErr.message}`)

  const { error: delErr } = await db.from('mail_deliveries').upsert(dataset.deliveries, { onConflict: 'id' })
  if (delErr) throw new Error(`Failed to upsert admin project deliveries: ${delErr.message}`)

  return {
    dry_run: false,
    admin_mailbox_provisioned: adminMailboxProvisioned,
    admin_mailbox_id: adminMailbox.id,
    admin_mailbox_email: adminMailbox.email_address,
    threads_count: dataset.threads.length,
    redo_threads_count: dataset.threads.filter((t) => t.isRedo).length,
    messages_count: dataset.messages.length,
    mailbox_items_count: dataset.mailboxItems.length,
    deliveries_count: dataset.deliveries.length,
  }
}
