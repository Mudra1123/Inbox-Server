-- ============================================================================
-- Optional Standalone Demo Seed: Shah Aagam Jan-Dec 2026 Internal Conversations
-- Uses Northstar Internal Company Mail (Migration 011) — EMPLOYEE TO EMPLOYEE.
--
-- IMPORTANT:
--   - Shah Aagam (shah.aagam@tejaskpai.com) is an EMPLOYEE, NOT a client.
--   - Refuses to proceed if shah.aagam@tejaskpai.com exists in public.clients.
--   - Uses existing active employee accounts & provisioned internal_mailboxes;
--     does NOT create duplicate users, auth accounts, or mailboxes.
--   - Inserts 12 threads and 24 messages (Jan-Dec 2026) in Asia/Kolkata (+05:30)
--     at 10:30 AM (Shah Aagam sent) and 2:15 PM (colleague reply next day).
--   - Preserves external_provider_event_id = NULL and provider_message_id = NULL.
--   - Safe & idempotent on repeated execution without touching unrelated mail
--     or real Gmail archives (conversations / emails tables untouched).
-- ============================================================================

DO $$
DECLARE
  v_client_conflict_count integer;
  v_shah_mb record;
  v_col_mb record;
  v_rec record;
  v_thread_id uuid;
  v_msg1_id uuid;
  v_msg2_id uuid;
  v_item1_sender_id uuid;
  v_item1_recip_id uuid;
  v_item2_sender_id uuid;
  v_item2_recip_id uuid;
  v_del1_id uuid;
  v_del2_id uuid;
  v_ts1 timestamptz;
  v_ts2 timestamptz;
  v_snip1 text;
  v_snip2 text;
BEGIN
  SELECT COUNT(*)
  INTO v_client_conflict_count
  FROM public.clients
  WHERE LOWER(email) = 'shah.aagam@tejaskpai.com';

  IF v_client_conflict_count > 0 THEN
    RAISE EXCEPTION 'Refusing to seed internal mail: shah.aagam@tejaskpai.com still exists in public.clients (% row(s)). Reconcile first.', v_client_conflict_count;
  END IF;

  SELECT m.id, m.user_id, m.display_name, m.email_address, m.status
  INTO v_shah_mb
  FROM public.internal_mailboxes m
  JOIN public.users u ON u.id = m.user_id
  WHERE LOWER(m.email_address) = 'shah.aagam@tejaskpai.com'
    AND m.status = 'active'
    AND u.is_active = true
    AND u.role = 'employee'
  LIMIT 1;

  IF v_shah_mb.id IS NULL THEN
    RAISE EXCEPTION 'Active employee account and provisioned internal_mailbox for shah.aagam@tejaskpai.com are required.';
  END IF;

  FOR v_rec IN
    SELECT * FROM (VALUES
      ('2026-01', 1, 'riya', 'riya.mehta@tejaskpai.com', 'Riya Mehta',
       '2026-01-08 10:30:00+05:30'::timestamptz, '2026-01-09 14:15:00+05:30'::timestamptz,
       '2026 Project Planning & Annual Client Delivery Objectives',
       E'Hi Riya Mehta,\n\nI am compiling our internal Q1 project coordination sheet so all account owners stay aligned on annual delivery objectives for 2026. Could you share your top three client relationship milestones for Q1, along with the accounts that need early kickoff reviews this month?\n\nOnce I have your list, I will map coordinator coverage and circulate the consolidated schedule before Monday’s internal standup.\n\nBest regards,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nThanks for pulling the 2026 planning matrix together. On the Client Relationship Management side, our main Q1 objectives are:\n1. Completing annual roadmap check-ins for all active corporate clients by January 28.\n2. Standardizing handover notes between discovery leads and project coordinators.\n3. Reducing average follow-up turnaround time on active accounts to under 24 hours.\n\nI have uploaded the prioritized Q1 account list to our shared planning folder so you can assign coordinator check-ins accordingly.\n\nWarm regards,\nRiya Mehta\nClient Relationship Manager',
       false),
      ('2026-02', 2, 'aarav', 'aarav.joshi@tejaskpai.com', 'Aarav Joshi',
       '2026-02-05 10:30:00+05:30'::timestamptz, '2026-02-06 14:15:00+05:30'::timestamptz,
       'Client Workflow Requirements & Intake Business Analysis',
       E'Hi Aarav Joshi,\n\nSeveral team leads flagged edge cases in how client intake notes transition into active project records inside Northstar. Before we schedule implementation tickets, could you review whether we need separate validation states for multi-contact accounts and follow-up handoffs?\n\nLet me know what gaps you see in the current workflow specification.\n\nRegards,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nI completed the business analysis review on our client workflow requirements this morning. Two clarifications should resolve those handoff gaps:\n- Treating Leads and Clients as a single unified record eliminates duplicate status updates during conversion.\n- Adding explicit item types for general follow-ups, tasks, and meeting follow-ups keeps coordinator queues clean.\n\nI have updated Section 4 of the Business Requirements Document and flagged the acceptance criteria for Kunal and Dev to review.\n\nBest regards,\nAarav Joshi\nBusiness Analyst',
       false),
      ('2026-03', 3, 'kunal', 'kunal.desai@tejaskpai.com', 'Kunal Desai',
       '2026-03-04 10:30:00+05:30'::timestamptz, '2026-03-05 14:15:00+05:30'::timestamptz,
       'March Sprint Planning & Milestone Dependencies',
       E'Hi Kunal Desai,\n\nAhead of our March sprint planning session, I reviewed the project deliverables due before quarter-end. Two reporting milestones depend on backend API sign-off from Dev’s stream and regression availability from Nisha.\n\nCan you confirm the target freeze dates for Sprint 5 so I can coordinate internal stakeholder demos without rushing QA?\n\nThanks,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nGood alignment check. For Sprint 5, we are locking feature merges on March 18, reserving March 19–24 exclusively for QA verification with Nisha, and running internal project milestone demos on March 26.\n\nPlease slot the client readiness updates into your coordinator tracker under those dates and ping me if any task carries over from Sprint 4.\n\nRegards,\nKunal Desai\nProject Manager',
       false),
      ('2026-04', 4, 'dev', 'dev.patel@tejaskpai.com', 'Dev Patel',
       '2026-04-06 10:30:00+05:30'::timestamptz, '2026-04-07 14:15:00+05:30'::timestamptz,
       'Dashboard Development & API Integration Status',
       E'Hi Dev Patel,\n\nWhen coordinators filter project timelines and follow-up counts on the dashboard, we noticed a small delay whenever multiple status widgets reload simultaneously. Are the dashboard summary endpoints already batched, or do we need an integration adjustment before the April release?\n\nBest,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nI profiled the dashboard API integration this morning and found two duplicate aggregate calls firing on filter changes. I consolidated the KPI and chart payloads into `/api/reports/dashboard` and added an index on the date lookup columns.\n\nStaging build response times dropped below 110 ms, and empty-state handling is also covered. Ready for you and Nisha to verify on staging.\n\nBest regards,\nDev Patel\nSoftware Developer',
       false),
      ('2026-05', 5, 'nisha', 'nisha.shah@tejaskpai.com', 'Nisha Shah',
       '2026-05-05 10:30:00+05:30'::timestamptz, '2026-05-06 14:15:00+05:30'::timestamptz,
       'May QA Testing Cycle & Bug Fix Verification',
       E'Hi Nisha Shah,\n\nI checked the May release bug tracker and saw three items marked ready for re-test—specifically modal form validation on mobile widths, CSV date formatting, and duplicate-click guards on save buttons.\n\nHave those fixes cleared your QA regression pass yet, or is there anything our coordination team should hold back from rollout notes?\n\nRegards,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nAll three bug fixes passed QA verification today:\n- Mobile modal scrolling and validation errors render cleanly without page reloads.\n- CSV export dates now format consistently in ISO YYYY-MM-DD.\n- Rapid double-clicks on save actions are debounced and blocked cleanly.\n\nI logged 48/48 passing test cases in the May QA sign-off summary, so we are cleared for release.\n\nBest,\nNisha Shah\nQA Engineer',
       false),
      ('2026-06', 6, 'kunal', 'kunal.desai@tejaskpai.com', 'Kunal Desai',
       '2026-06-08 10:30:00+05:30'::timestamptz, '2026-06-09 14:15:00+05:30'::timestamptz,
       'Mid-Year Project Progress & Delivery Review',
       E'Hi Kunal Desai,\n\nWe are approaching the midpoint of 2026 and compiling the Jan–Jun project delivery review for leadership. Could you confirm which projects are marked Delivered versus Under Review right now, and highlight any scope items carrying into Q3?\n\nBest regards,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nHere is our verified H1 delivery summary:\n- Completed & Delivered on schedule: 4 core client portal engagements.\n- Currently Under Review with zero overdue tasks: 2 active deliverables scheduled to close before June 28.\n- Q3 carryover: only the phase-two reporting export enhancements requested last week.\n\nI have added the delivery metrics table to the mid-year review pack for tomorrow’s internal checkpoint.\n\nBest regards,\nKunal Desai\nProject Manager',
       true),
      ('2026-07', 7, 'aarav', 'aarav.joshi@tejaskpai.com', 'Aarav Joshi',
       '2026-07-06 10:30:00+05:30'::timestamptz, '2026-07-07 14:15:00+05:30'::timestamptz,
       'Q3 Reporting Requirements & Export Format Specification',
       E'Hi Aarav Joshi,\n\nTeam leads requested clearer monthly breakdowns in our CSV, Excel, and PDF exports—especially grouping client communication counts alongside project completion status. Can you confirm the exact column schema we should support in Q3 reports?\n\nThanks,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nI finalized the Q3 reporting specification so all three export formats stay aligned:\n- Excel (`.xlsx`) includes both an Executive Summary tab and a Client-wise Breakdown sheet.\n- CSV keeps flat UTF-8 columns with unambiguous date headers.\n- PDF renders clean tabular counts for completed, ongoing, pending, and overdue follow-ups.\n\nI shared the field mapping sheet with Dev so implementation stays backward-compatible.\n\nRegards,\nAarav Joshi\nBusiness Analyst',
       false),
      ('2026-08', 8, 'dev', 'dev.patel@tejaskpai.com', 'Dev Patel',
       '2026-08-05 10:30:00+05:30'::timestamptz, '2026-08-06 14:15:00+05:30'::timestamptz,
       'Document Management Isolation & Storage Performance',
       E'Hi Dev Patel,\n\nWith project document uploads growing steadily across teams, we want to ensure private bucket permissions and signed download links stay fast without relaxing per-project access boundaries. Have you completed the August storage performance pass?\n\nBest,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nYes—our document management update is live on staging. Every download still verifies project-level authorization before issuing a 60-second signed URL from private storage, and we added batched metadata queries plus strict filename sanitization.\n\nAverage download link generation is now under 45 ms, and unauthorized cross-project requests remain blocked with HTTP 403.\n\nRegards,\nDev Patel\nSoftware Developer',
       false),
      ('2026-09', 9, 'nisha', 'nisha.shah@tejaskpai.com', 'Nisha Shah',
       '2026-09-07 10:30:00+05:30'::timestamptz, '2026-09-08 14:15:00+05:30'::timestamptz,
       'September Release User Acceptance Testing (UAT) Coordination',
       E'Hi Nisha Shah,\n\nOur coordinators are ready to assist with September User Acceptance Testing across role permissions, internal mailbox threads, and follow-up reminders. Can you share the UAT scenario checklist and environment cutoff time?\n\nRegards,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nI published the September UAT checklist in the team workspace. Please have coordinators verify:\n1. Employee vs Administrator route isolation across Clients, Projects, and Company Mail.\n2. Thread reply ordering and attachment downloads inside Company Mail.\n3. Cross-browser layout checks on Chrome and Edge.\n\nPlease log all UAT observations before 5:00 PM Friday so we can finalize sign-off.\n\nWarm regards,\nNisha Shah\nQA Engineer',
       false),
      ('2026-10', 10, 'riya', 'riya.mehta@tejaskpai.com', 'Riya Mehta',
       '2026-10-06 10:30:00+05:30'::timestamptz, '2026-10-07 14:15:00+05:30'::timestamptz,
       'Internal Employee Coordination & Portal Adoption Check-In',
       E'Hi Riya Mehta,\n\nNow that more staff are coordinating daily tasks and follow-ups inside Northstar, a few newer team members asked for a quick walkthrough on linking communication logs and using Company Mail folders effectively. Should we run an internal enablement session next week?\n\nBest,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nThat is a great initiative. Adoption has climbed noticeably since September, and a focused 30-minute enablement session will eliminate ad-hoc status pings.\n\nLet us schedule two short slots next Tuesday and Wednesday, covering unified Clients & Leads updates, follow-up tracking, and Company Mail etiquette. I will send out calendar invites once you confirm attendees.\n\nBest regards,\nRiya Mehta\nClient Relationship Manager',
       false),
      ('2026-11', 11, 'dev', 'dev.patel@tejaskpai.com', 'Dev Patel',
       '2026-11-05 10:30:00+05:30'::timestamptz, '2026-11-06 14:15:00+05:30'::timestamptz,
       'November Security Improvements & Backup Verification Drill',
       E'Hi Dev Patel,\n\nFor our November operational audit, I need confirmation that recent authentication rate-limiting updates, RLS policy checks, and automated database backup restore drills are documented and verified. How did this week’s restore verification go?\n\nThanks,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nEverything passed cleanly:\n- Persistent authentication rate limiting and single-use setup token hashing are verified.\n- Column-level user grants and private storage bucket policies passed audit checks.\n- Yesterday’s staging backup restore drill completed with zero data loss and full checksum parity.\n\nI have uploaded the November security and backup verification log for your audit packet.\n\nBest regards,\nDev Patel\nSoftware Developer',
       false),
      ('2026-12', 12, 'riya', 'riya.mehta@tejaskpai.com', 'Riya Mehta',
       '2026-12-15 10:30:00+05:30'::timestamptz, '2026-12-16 14:15:00+05:30'::timestamptz,
       '2026 Year-End Operational Review & 2027 Planning',
       E'Hi Riya Mehta,\n\nThank you for all the collaboration across this year’s launches and milestones. Ahead of Friday’s year-end review meeting, I am gathering lessons learned from our project workflows and early capacity targets for Q1 2027.\n\nWhat priorities would you like highlighted in the 2027 roadmap deck?\n\nWarm regards,\nShah Aagam\nProject Coordinator',
       E'Hi Shah Aagam,\n\nThank you for keeping our project coordination running so smoothly throughout 2026! For the 2027 planning deck, let us highlight:\n1. Expanding automated quarterly reporting and SLA dashboards.\n2. Onboarding new coordinators cleanly with standardized playbooks.\n3. Continuing tight collaboration between Engineering, QA, Business Analysis, and Client Relations.\n\nLooking forward to finalizing the 2027 roadmap together on Friday.\n\nWarm regards,\nRiya Mehta\nClient Relationship Manager',
       true)
    ) AS t(month_key, month_num, col_key, col_email, col_name, ts1, ts2, subject, body1, body2, is_starred)
  LOOP
    SELECT m.id, m.user_id, m.display_name, m.email_address, m.status
    INTO v_col_mb
    FROM public.internal_mailboxes m
    JOIN public.users u ON u.id = m.user_id
    WHERE LOWER(m.email_address) = LOWER(v_rec.col_email)
      AND m.status = 'active'
      AND u.is_active = true
    LIMIT 1;

    IF v_col_mb.id IS NULL THEN
      RAISE EXCEPTION 'Active employee mailbox required for colleague % (%).', v_rec.col_name, v_rec.col_email;
    END IF;

    v_ts1 := v_rec.ts1;
    v_ts2 := v_rec.ts2;
    v_snip1 := LEFT(regexp_replace(v_rec.body1, '\s+', ' ', 'g'), 140);
    v_snip2 := LEFT(regexp_replace(v_rec.body2, '\s+', ' ', 'g'), 140);

    SELECT id INTO v_msg1_id
    FROM public.mail_messages
    WHERE sender_mailbox_id = v_shah_mb.id
      AND subject = v_rec.subject
      AND sent_at = v_ts1
    LIMIT 1;

    IF v_msg1_id IS NULL THEN
      v_thread_id := gen_random_uuid();
      INSERT INTO public.mail_messages (
        thread_id, parent_message_id, sender_mailbox_id, sender_user_id,
        from_name, from_email, to_emails, cc_emails,
        subject, snippet, body_text, body_html, source_channel,
        status, is_draft, sent_at, created_at
      ) VALUES (
        v_thread_id, NULL, v_shah_mb.id, v_shah_mb.user_id,
        COALESCE(v_shah_mb.display_name, 'Shah Aagam'), LOWER(v_shah_mb.email_address),
        ARRAY[LOWER(v_col_mb.email_address)], ARRAY[]::text[],
        v_rec.subject, v_snip1, v_rec.body1, NULL, 'internal',
        'sent', false, v_ts1, v_ts1
      )
      RETURNING id INTO v_msg1_id;
    ELSE
      SELECT thread_id INTO v_thread_id FROM public.mail_messages WHERE id = v_msg1_id;
    END IF;

    SELECT id INTO v_msg2_id
    FROM public.mail_messages
    WHERE thread_id = v_thread_id
      AND parent_message_id = v_msg1_id
      AND sender_mailbox_id = v_col_mb.id
    LIMIT 1;

    IF v_msg2_id IS NULL THEN
      INSERT INTO public.mail_messages (
        thread_id, parent_message_id, sender_mailbox_id, sender_user_id,
        from_name, from_email, to_emails, cc_emails,
        subject, snippet, body_text, body_html, source_channel,
        status, is_draft, sent_at, created_at
      ) VALUES (
        v_thread_id, v_msg1_id, v_col_mb.id, v_col_mb.user_id,
        COALESCE(v_col_mb.display_name, v_rec.col_name), LOWER(v_col_mb.email_address),
        ARRAY[LOWER(v_shah_mb.email_address)], ARRAY[]::text[],
        'Re: ' || v_rec.subject, v_snip2, v_rec.body2, NULL, 'internal',
        'sent', false, v_ts2, v_ts2
      )
      RETURNING id INTO v_msg2_id;
    END IF;

    INSERT INTO public.mail_mailbox_items (mailbox_id, message_id, folder, recipient_role, is_unread, is_starred, is_archived, created_at)
    VALUES
      (v_shah_mb.id, v_msg1_id, 'Sent', 'sender', false, false, false, v_ts1),
      (v_col_mb.id, v_msg1_id, 'Inbox', 'to', false, false, false, v_ts1),
      (v_col_mb.id, v_msg2_id, 'Sent', 'sender', false, false, false, v_ts2),
      (v_shah_mb.id, v_msg2_id, 'Inbox', 'to', false, v_rec.is_starred, false, v_ts2)
    ON CONFLICT (mailbox_id, message_id, recipient_role) DO NOTHING;

    INSERT INTO public.mail_deliveries (
      message_id, recipient_mailbox_id, recipient_email, delivery_scope,
      delivery_channel, idempotency_key, status, attempts, provider_message_id, delivered_at, created_at
    ) VALUES
      (v_msg1_id, v_col_mb.id, LOWER(v_col_mb.email_address), 'internal', 'internal_portal',
       'demo-shah-aagam-2026:' || v_rec.month_key || ':1:' || LOWER(v_col_mb.email_address),
       'sent', 1, NULL, v_ts1, v_ts1),
      (v_msg2_id, v_shah_mb.id, LOWER(v_shah_mb.email_address), 'internal', 'internal_portal',
       'demo-shah-aagam-2026:' || v_rec.month_key || ':2:' || LOWER(v_shah_mb.email_address),
       'sent', 1, NULL, v_ts2, v_ts2)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END LOOP;
END $$;
