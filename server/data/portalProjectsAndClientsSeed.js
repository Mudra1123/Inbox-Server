const PLANS = [
  {
    employeeEmail: 'adam@tejaskpai.com',
    client: {
      name: 'Claire Bennett',
      company_name: 'Northbridge Health Systems',
      email: 'claire.bennett@northbridgehealth.ca',
      country: 'Canada',
      city: 'Toronto',
      phone: '+1 (416) 555-0142',
      company_address: '210 King Street West, Suite 900, Toronto, ON',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Direct Referral',
      estimated_value: 34000,
      date_added: '2026-10-12',
      follow_up_date: '2026-12-28',
      internal_notes: 'Healthcare HR digitization client managed by HR team.',
    },
    projects: [
      {
        name: 'Employee Onboarding & HR Compliance Portal',
        category: 'HR & Compliance',
        description:
          'Configure digital onboarding checklists, policy acknowledgments, and role-based document verification for regional clinic hires.',
        assigned_date: '2026-10-15',
        start_date: '2026-10-18',
        deadline: '2027-01-15',
        delivery_date: null,
        priority: 'High',
        amount: 19500,
        status: 'In Progress',
        progress: 65,
        notes: 'Policy sign-off module approved; final compliance audit workflow under test.',
        update_text: 'Completed clinic onboarding templates and compliance role mapping; final UAT walkthrough scheduled with HR.',
      },
      {
        name: 'Payroll Sync & Leave Approval Workflow',
        category: 'HR Operations',
        description:
          'Streamline monthly leave accrual exports and supervisor approval routing across six Ontario healthcare branches.',
        assigned_date: '2026-11-04',
        start_date: '2026-11-06',
        deadline: '2026-12-30',
        delivery_date: null,
        priority: 'Normal',
        amount: 14500,
        status: 'Under Review',
        progress: 90,
        notes: 'Awaiting client HR director sign-off on overtime rounding rules.',
        update_text: 'Export validation and multi-stage leave approval matrix handed over for final HR director review.',
      },
    ],
  },
  {
    employeeEmail: 'eve@tejaskpai.com',
    client: {
      name: 'Marcus Reid',
      company_name: 'Boreal Timber & Logistics',
      email: 'marcus.reid@boreallogistics.ca',
      country: 'Canada',
      city: 'Vancouver',
      phone: '+1 (604) 555-0188',
      company_address: '885 West Georgia Street, Suite 1400, Vancouver, BC',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Inbound Inquiry',
      estimated_value: 29000,
      date_added: '2026-10-20',
      follow_up_date: '2026-12-29',
      internal_notes: 'Annual logistics account retention and executive reporting deliverables.',
    },
    projects: [
      {
        name: 'Annual Account Renewal & SLA Playbook',
        category: 'Account Management',
        description:
          'Prepare 2027 service-level tiers, regional dispatch escalation matrices, and renewal commercial terms for Pacific depots.',
        assigned_date: '2026-10-22',
        start_date: '2026-10-25',
        deadline: '2027-01-10',
        delivery_date: null,
        priority: 'High',
        amount: 16500,
        status: 'In Progress',
        progress: 55,
        notes: 'Draft tier pricing reviewed with procurement; updating cold-chain SLA clause.',
        update_text: 'Aligned account SLA metrics with Pacific dispatch leads and shared draft renewal schedule.',
      },
      {
        name: 'Executive QBR & Utilization Reporting Pack',
        category: 'Client Success',
        description:
          'Consolidate quarterly ticket volume, fulfillment turnaround metrics, and stakeholder feedback decks ahead of Q1 QBR.',
        assigned_date: '2026-11-28',
        start_date: '2026-12-01',
        deadline: '2027-01-22',
        delivery_date: null,
        priority: 'Normal',
        amount: 12500,
        status: 'Assigned',
        progress: 25,
        notes: 'Initial quarterly telemetry pulled; formatting executive benchmark slides.',
        update_text: 'Collected Q4 fulfillment logs and structured QBR benchmark comparison tables.',
      },
    ],
  },
  {
    employeeEmail: 'riya.mehta@tejaskpai.com',
    client: {
      name: 'Sophia Laurent',
      company_name: 'Aurelia FinTech Canada',
      email: 'sophia.laurent@aureliafintech.ca',
      country: 'Canada',
      city: 'Montreal',
      phone: '+1 (514) 555-0163',
      company_address: '1250 Rene-Levesque Blvd W, Montreal, QC',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Executive Partner',
      estimated_value: 46000,
      date_added: '2026-09-14',
      follow_up_date: '2027-01-05',
      internal_notes: 'Key enterprise fintech partner across Montreal and Toronto compliance teams.',
    },
    projects: [
      {
        name: 'Enterprise Client Onboarding & Escalation Matrix',
        category: 'CRM Engagement',
        description:
          'Establish structured kickoff playbooks, bilingual stakeholder communication cadences, and VIP SLA escalation paths.',
        assigned_date: '2026-09-18',
        start_date: '2026-09-21',
        deadline: '2026-11-25',
        delivery_date: '2026-11-22',
        priority: 'High',
        amount: 24000,
        status: 'Delivered',
        progress: 100,
        notes: 'Signed off by Aurelia Operations VP ahead of schedule.',
        update_text: 'Delivered complete onboarding playbook and escalation matrix; client sign-off archived.',
      },
      {
        name: '2027 Strategic Account Retention Roadmap',
        category: 'Account Growth',
        description:
          'Build multi-quarter relationship cadence, executive sponsor touchpoints, and cross-team expansion opportunities for 2027.',
        assigned_date: '2026-11-18',
        start_date: '2026-11-20',
        deadline: '2027-01-25',
        delivery_date: null,
        priority: 'Normal',
        amount: 22000,
        status: 'In Progress',
        progress: 70,
        notes: 'Q1–Q3 stakeholder review milestones agreed.',
        update_text: 'Finalized H1 executive touchpoint calendar and drafted Q2 expansion scope.',
      },
    ],
  },
  {
    employeeEmail: 'kunal.desai@tejaskpai.com',
    client: {
      name: 'Daniel Brooks',
      company_name: 'Silverline Retail Group',
      email: 'daniel.brooks@silverlineretail.ca',
      country: 'Canada',
      city: 'Calgary',
      phone: '+1 (403) 555-0129',
      company_address: '425 1st Street SW, Calgary, AB',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Conference Lead',
      estimated_value: 52000,
      date_added: '2026-10-03',
      follow_up_date: '2026-12-26',
      internal_notes: 'Multi-region retail ERP rollout with weekly sprint steering reviews.',
    },
    projects: [
      {
        name: 'Multi-Branch ERP Rollout & Milestone Governance',
        category: 'Delivery Management',
        description:
          'Coordinate Western Canada store cutovers, sprint freeze windows, and cross-functional delivery readiness gates.',
        assigned_date: '2026-10-05',
        start_date: '2026-10-08',
        deadline: '2027-01-18',
        delivery_date: null,
        priority: 'Urgent',
        amount: 34000,
        status: 'In Progress',
        progress: 75,
        notes: 'Calgary and Edmonton branches live; Banff warehouse cutover scheduled next.',
        update_text: 'Completed wave-2 branch cutover verification and updated milestone burndown for week 10.',
      },
      {
        name: 'Q1 Sprint Capacity & Risk Register Setup',
        category: 'Project Planning',
        description:
          'Define engineering/QA allocation buffers, dependency tracking boards, and weekly executive risk escalations for Q1.',
        assigned_date: '2026-11-10',
        start_date: '2026-11-12',
        deadline: '2026-12-29',
        delivery_date: null,
        priority: 'Normal',
        amount: 18000,
        status: 'Under Review',
        progress: 85,
        notes: 'Capacity matrix under client PMO review.',
        update_text: 'Submitted Q1 sprint allocation matrix and critical-path risk register for PMO sign-off.',
      },
    ],
  },
  {
    employeeEmail: 'dev.patel@tejaskpai.com',
    client: {
      name: 'Hannah Vance',
      company_name: 'Veridian Energy Analytics',
      email: 'hannah.vance@veridianenergy.ca',
      country: 'Canada',
      city: 'Ottawa',
      phone: '+1 (613) 555-0174',
      company_address: '150 Elgin Street, Suite 700, Ottawa, ON',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Technical RFP',
      estimated_value: 44000,
      date_added: '2026-09-25',
      follow_up_date: '2027-01-04',
      internal_notes: 'Engineering and security architecture client for energy telemetry portal.',
    },
    projects: [
      {
        name: 'Telemetry Dashboard API & Query Optimization',
        category: 'Software Engineering',
        description:
          'Consolidate high-frequency KPI endpoints, add composite PostgreSQL date/client indexes, and cut summary response latency under 120 ms.',
        assigned_date: '2026-10-10',
        start_date: '2026-10-12',
        deadline: '2027-01-12',
        delivery_date: null,
        priority: 'High',
        amount: 25000,
        status: 'In Progress',
        progress: 80,
        notes: 'Composite index deployed on staging; load test sustaining <95 ms p95.',
        update_text: 'Consolidated batched dashboard telemetry queries and verified sub-100 ms staging response times.',
      },
      {
        name: 'Signed Document Vault & Rate-Limit Hardening',
        category: 'Security & Storage',
        description:
          'Implement 60-second signed private bucket download URLs, strict path validation, and PostgreSQL-backed rate limiting.',
        assigned_date: '2026-09-28',
        start_date: '2026-10-01',
        deadline: '2026-12-05',
        delivery_date: '2026-12-02',
        priority: 'Normal',
        amount: 19000,
        status: 'Completed',
        progress: 100,
        notes: 'Security penetration re-test passed with zero findings.',
        update_text: 'Shipped short-lived signed vault URLs and verified atomic rate-limit enforcement.',
      },
    ],
  },
  {
    employeeEmail: 'nisha.shah@tejaskpai.com',
    client: {
      name: 'Dr. Priya Nair',
      company_name: 'Cedarcrest Medical Labs',
      email: 'priya.nair@cedarcrestlabs.ca',
      country: 'Canada',
      city: 'Halifax',
      phone: '+1 (902) 555-0156',
      company_address: '1959 Upper Water Street, Halifax, NS',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Compliance Referral',
      estimated_value: 31500,
      date_added: '2026-10-08',
      follow_up_date: '2026-12-30',
      internal_notes: 'Clinical lab client requiring strict QA audit trails and role isolation.',
    },
    projects: [
      {
        name: 'End-to-End Regression Suite & UAT Sign-Off',
        category: 'QA & Compliance',
        description:
          'Build automated regression coverage across portal forms, client assignment visibility, and cross-browser modal workflows.',
        assigned_date: '2026-10-14',
        start_date: '2026-10-16',
        deadline: '2027-01-14',
        delivery_date: null,
        priority: 'High',
        amount: 17500,
        status: 'In Progress',
        progress: 60,
        notes: 'Chrome and Edge desktop suites passing; mobile viewport assertions underway.',
        update_text: 'Automated 48 core regression assertions across portal modals, forms, and assignee filters.',
      },
      {
        name: 'CSV/Excel Export & Role Isolation Audit',
        category: 'Release Verification',
        description:
          'Validate ISO date consistency across Excel/CSV exports and verify row-level isolation between employee and admin sessions.',
        assigned_date: '2026-10-09',
        start_date: '2026-10-11',
        deadline: '2026-12-10',
        delivery_date: '2026-12-08',
        priority: 'Normal',
        amount: 14000,
        status: 'Completed',
        progress: 100,
        notes: 'Audit report signed and stored in release documentation.',
        update_text: 'Completed full RBAC isolation and export formatting audit with 100% passing verification.',
      },
    ],
  },
  {
    employeeEmail: 'aarav.joshi@tejaskpai.com',
    client: {
      name: 'Nathan Cole',
      company_name: 'Redwood Manufacturing Co.',
      email: 'nathan.cole@redwoodmfg.ca',
      country: 'Canada',
      city: 'Edmonton',
      phone: '+1 (780) 555-0137',
      company_address: '10180 101 Street NW, Edmonton, AB',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Inbound Inquiry',
      estimated_value: 28500,
      date_added: '2026-09-30',
      follow_up_date: '2027-01-03',
      internal_notes: 'Industrial manufacturing client consolidating lead intake and executive KPI reporting.',
    },
    projects: [
      {
        name: 'Unified Leads-to-Clients Intake Requirements Spec',
        category: 'Business Analysis',
        description:
          'Document canonical customer lifecycle stages, deduplication rules, and conversion mapping without duplicate records.',
        assigned_date: '2026-10-02',
        start_date: '2026-10-04',
        deadline: '2026-11-30',
        delivery_date: '2026-11-28',
        priority: 'Normal',
        amount: 13500,
        status: 'Delivered',
        progress: 100,
        notes: 'Approved baseline specification for unified CRM architecture.',
        update_text: 'Delivered signed functional specification and state transition table for client lifecycle.',
      },
      {
        name: 'SLA Turnaround & KPI Data Dictionary',
        category: 'Reporting Analytics',
        description:
          'Define standardized Excel, CSV, and PDF KPI definitions covering follow-up turnaround, active workloads, and completion velocity.',
        assigned_date: '2026-11-15',
        start_date: '2026-11-18',
        deadline: '2027-01-20',
        delivery_date: null,
        priority: 'High',
        amount: 15000,
        status: 'In Progress',
        progress: 50,
        notes: 'Reviewing turnaround percentile formulas with operations stakeholders.',
        update_text: 'Published draft KPI field mapping dictionary covering Excel summary and breakdown sheets.',
      },
    ],
  },
  {
    employeeEmail: 'shah.aagam@tejaskpai.com',
    client: {
      name: 'Liam Mercer',
      company_name: 'Harborview Maritime Freight',
      email: 'liam.mercer@harborviewfreight.ca',
      country: 'Canada',
      city: 'Victoria',
      phone: '+1 (250) 555-0191',
      company_address: '747 Fort Street, Suite 500, Victoria, BC',
      client_type: 'Corporate',
      status: 'Active',
      lead_source: 'Partner Network',
      estimated_value: 26500,
      date_added: '2026-10-28',
      follow_up_date: '2026-12-31',
      internal_notes: 'Maritime logistics coordination account managed by Project Coordination.',
    },
    projects: [
      {
        name: 'Cross-Team Milestone Tracker & Standup Cadence',
        category: 'Project Coordination',
        description:
          'Coordinate port operations onboarding milestones, inter-team dependencies, and weekly delivery status summaries.',
        assigned_date: '2026-11-01',
        start_date: '2026-11-03',
        deadline: '2027-01-19',
        delivery_date: null,
        priority: 'High',
        amount: 15500,
        status: 'In Progress',
        progress: 65,
        notes: 'Weekly standup tracker active across engineering, QA, and client operations.',
        update_text: 'Synchronized weekly dependency log across operations and cleared Q4 dockside milestone review.',
      },
      {
        name: 'Client Documentation & Follow-Up Handover Kit',
        category: 'Delivery Operations',
        description:
          'Compile structured handover checklists, open action items, and post-launch support runbooks for client port coordinators.',
        assigned_date: '2026-11-22',
        start_date: '2026-11-25',
        deadline: '2027-01-28',
        delivery_date: null,
        priority: 'Normal',
        amount: 11000,
        status: 'Waiting for Client',
        progress: 45,
        notes: 'Draft handover guide shared; waiting on Harborview dispatcher contact list.',
        update_text: 'Shared draft handover checklist and awaiting final Victoria dispatcher directory from client.',
      },
    ],
  },
]

export function getPortalProjectsAndClientsSeedPlan() {
  return PLANS.map((p) => ({
    employeeEmail: p.employeeEmail,
    client: { ...p.client },
    projects: p.projects.map((proj) => ({ ...proj })),
  }))
}

export async function seedPortalProjectsAndClients(db, { dryRun = false } = {}) {
  if (!db) throw new Error('Database client is required.')

  const [{ data: users, error: uErr }, { data: existingClients, error: cErr }] = await Promise.all([
    db.from('users').select('id, email, full_name, role, job_title, is_active'),
    db.from('clients').select('id, client_code, name, company_name, email, assigned_employee_id'),
  ])

  if (uErr) throw new Error(`Failed to fetch portal users: ${uErr.message}`)
  if (cErr) throw new Error(`Failed to fetch existing clients: ${cErr.message}`)

  const adminUser = (users || []).find((u) => u.role === 'admin' && u.is_active) || null
  const activeEmployees = (users || []).filter((u) => u.role === 'employee' && u.is_active)
  const employeeByEmail = new Map(activeEmployees.map((u) => [String(u.email).toLowerCase(), u]))
  const clientByEmail = new Map((existingClients || []).map((c) => [String(c.email).toLowerCase(), c]))

  // Verify every planned employee exists and is active, and check whether every active employee is covered
  const missingEmployees = []
  for (const plan of PLANS) {
    if (!employeeByEmail.has(plan.employeeEmail.toLowerCase())) {
      missingEmployees.push(plan.employeeEmail)
    }
  }
  if (missingEmployees.length > 0) {
    throw new Error(`Missing or inactive target employee account(s): ${missingEmployees.join(', ')}`)
  }

  const coveredEmails = new Set(PLANS.map((p) => p.employeeEmail.toLowerCase()))
  const uncoveredActiveEmployees = activeEmployees
    .filter((emp) => !coveredEmails.has(String(emp.email).toLowerCase()))
    .map((emp) => emp.email)
  if (uncoveredActiveEmployees.length > 0) {
    throw new Error(`Active employee(s) missing from project seed plan: ${uncoveredActiveEmployees.join(', ')}`)
  }

  // Guard: never create a client record with Shah Aagam's email
  for (const plan of PLANS) {
    if (String(plan.client.email).toLowerCase() === 'shah.aagam@tejaskpai.com') {
      throw new Error('Client seed cannot use shah.aagam@tejaskpai.com.')
    }
  }

  if (dryRun) {
    return {
      dry_run: true,
      employees_covered: PLANS.length,
      clients_planned: PLANS.length,
      projects_planned: PLANS.reduce((sum, p) => sum + p.projects.length, 0),
      plans: getPortalProjectsAndClientsSeedPlan(),
    }
  }

  let clientsCreated = 0
  let clientsReused = 0
  let projectsCreated = 0
  let projectsReused = 0
  let updatesCreated = 0
  const seededSummary = []

  for (const plan of PLANS) {
    const employee = employeeByEmail.get(plan.employeeEmail.toLowerCase())
    const clientEmailKey = plan.client.email.toLowerCase()
    let clientRow = clientByEmail.get(clientEmailKey) || null

    if (!clientRow) {
      const insertClient = {
        ...plan.client,
        email: clientEmailKey,
        assigned_employee_id: employee.id,
        created_by: adminUser?.id || employee.id,
        is_demo: false,
      }
      const { data: createdClient, error: insClientErr } = await db
        .from('clients')
        .insert(insertClient)
        .select('id, client_code, name, company_name, email, assigned_employee_id')
        .single()
      if (insClientErr) {
        throw new Error(`Failed to insert client ${plan.client.company_name}: ${insClientErr.message}`)
      }
      clientRow = createdClient
      clientByEmail.set(clientEmailKey, clientRow)
      clientsCreated += 1
    } else {
      clientsReused += 1
    }

    const { data: existingClientProjects, error: epErr } = await db
      .from('projects')
      .select('id, project_code, name, client_id, assigned_employee_id, status')
      .eq('client_id', clientRow.id)
    if (epErr) {
      throw new Error(`Failed to inspect existing projects for client ${clientRow.company_name}: ${epErr.message}`)
    }
    const projectByName = new Map((existingClientProjects || []).map((p) => [p.name, p]))

    const employeeProjects = []
    for (const projDef of plan.projects) {
      let projectRow = projectByName.get(projDef.name) || null
      if (!projectRow) {
        const { update_text, ...projFields } = projDef
        const { data: createdProj, error: insProjErr } = await db
          .from('projects')
          .insert({
            ...projFields,
            client_id: clientRow.id,
            assigned_employee_id: employee.id,
            created_by: adminUser?.id || employee.id,
            is_demo: false,
          })
          .select('id, project_code, name, client_id, assigned_employee_id, status')
          .single()
        if (insProjErr) {
          throw new Error(`Failed to insert project "${projDef.name}": ${insProjErr.message}`)
        }
        projectRow = createdProj
        projectsCreated += 1
      } else {
        projectsReused += 1
      }

      if (projDef.update_text) {
        const { data: existingUpdates, error: updCheckErr } = await db
          .from('project_updates')
          .select('id')
          .eq('project_id', projectRow.id)
          .eq('update_text', projDef.update_text)
          .limit(1)
        if (updCheckErr) {
          throw new Error(`Failed to inspect updates for "${projectRow.name}": ${updCheckErr.message}`)
        }
        if (!existingUpdates || existingUpdates.length === 0) {
          const { error: insUpdErr } = await db.from('project_updates').insert({
            project_id: projectRow.id,
            employee_id: employee.id,
            status_before: 'Assigned',
            status_after: projectRow.status,
            progress_percent: projDef.progress,
            update_text: projDef.update_text,
            is_demo: false,
          })
          if (insUpdErr) {
            throw new Error(`Failed to insert project update for "${projectRow.name}": ${insUpdErr.message}`)
          }
          updatesCreated += 1
        }
      }

      employeeProjects.push({
        id: projectRow.id,
        project_code: projectRow.project_code,
        name: projectRow.name,
        status: projectRow.status,
      })
    }

    seededSummary.push({
      employee: {
        id: employee.id,
        full_name: employee.full_name,
        email: employee.email,
        job_title: employee.job_title,
      },
      client: {
        id: clientRow.id,
        client_code: clientRow.client_code,
        name: clientRow.name,
        company_name: clientRow.company_name,
        email: clientRow.email,
      },
      projects: employeeProjects,
    })
  }

  return {
    dry_run: false,
    employees_covered: PLANS.length,
    clients_created: clientsCreated,
    clients_reused: clientsReused,
    projects_created: projectsCreated,
    projects_reused: projectsReused,
    updates_created: updatesCreated,
    summary: seededSummary,
  }
}
