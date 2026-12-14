-- ============================================================================
-- Optional Clearly-Labeled Demo Seed Data (Jan 1, 2026 - Jun 30, 2026)
-- All records are explicitly flagged is_demo = true.
-- NOTE: No fake Gmail messages or conversations are seeded.
-- ============================================================================

DO $$
DECLARE
  v_emp_id uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_c3 uuid;
  v_c4 uuid;
  v_c5 uuid;
  v_c6 uuid;
  v_p1 uuid;
  v_p2 uuid;
  v_p3 uuid;
  v_p4 uuid;
  v_p5 uuid;
  v_p6 uuid;
BEGIN
  SELECT id INTO v_emp_id FROM public.users ORDER BY created_at ASC LIMIT 1;

  -- Demo Canadian Clients (Jan - Jun 2026)
  INSERT INTO public.clients (
    client_code, name, company_name, email, alternative_email, country, city, phone,
    company_address, client_type, status, date_added, assigned_employee_id, internal_notes, is_demo
  ) VALUES
    ('CL-1001', 'Sophie Martin', 'Maple & Co. Studio', 'sophie@mapleco.example', 'billing@mapleco.example', 'Canada', 'Toronto', '+1 (416) 555-0142', '240 Queen St W, Toronto, ON', 'Agency', 'Active', '2026-01-08', v_emp_id, '[DEMO RECORD] Brand and web partner in Toronto.', true),
    ('CL-1002', 'Ethan Chen', 'Northline Analytics', 'ethan@northline.example', NULL, 'Canada', 'Vancouver', '+1 (604) 555-0188', '1055 W Georgia St, Vancouver, BC', 'SaaS', 'Active', '2026-02-13', v_emp_id, '[DEMO RECORD] Product analytics platform.', true),
    ('CL-1003', 'Amara Singh', 'Juniper Health', 'amara@juniperhealth.example', 'ops@juniperhealth.example', 'Canada', 'Ottawa', '+1 (613) 555-0116', '150 Elgin St, Ottawa, ON', 'Healthcare', 'Active', '2026-03-04', v_emp_id, '[DEMO RECORD] Healthcare communications partner.', true),
    ('CL-1004', 'Noah Tremblay', 'Atelier Laurent', 'noah@atelierlaurent.example', NULL, 'Canada', 'Montreal', '+1 (514) 555-0127', '404 Rue Saint-Pierre, Montreal, QC', 'Retail', 'Active', '2026-04-21', v_emp_id, '[DEMO RECORD] Bilingual retail storefront client.', true),
    ('CL-1005', 'Olivia Brooks', 'Cedar Peak Goods', 'olivia@cedarpeak.example', NULL, 'Canada', 'Calgary', '+1 (403) 555-0193', '225 6 Ave SW, Calgary, AB', 'E-commerce', 'Interested', '2026-05-11', v_emp_id, '[DEMO RECORD] Outdoor e-commerce brand.', true),
    ('CL-1006', 'Liam Gagnon', 'Harbourfront Logistics', 'liam@harbourfront.example', NULL, 'Canada', 'Halifax', '+1 (902) 555-0164', '1801 Hollis St, Halifax, NS', 'Enterprise', 'Inactive', '2026-01-22', v_emp_id, '[DEMO RECORD] Q1 completed engagement, currently inactive.', true)
  ON CONFLICT (client_code) DO NOTHING;

  SELECT id INTO v_c1 FROM public.clients WHERE client_code = 'CL-1001';
  SELECT id INTO v_c2 FROM public.clients WHERE client_code = 'CL-1002';
  SELECT id INTO v_c3 FROM public.clients WHERE client_code = 'CL-1003';
  SELECT id INTO v_c4 FROM public.clients WHERE client_code = 'CL-1004';
  SELECT id INTO v_c5 FROM public.clients WHERE client_code = 'CL-1005';
  SELECT id INTO v_c6 FROM public.clients WHERE client_code = 'CL-1006';

  -- Demo Leads
  INSERT INTO public.leads (
    lead_code, contact_name, company_name, email, phone, country, city, company_address,
    client_type, status, source, estimated_value, communication_notes, follow_up_date,
    assigned_employee_id, date_added, is_demo
  ) VALUES
    ('LD-1001', 'Chloe Bouchard', 'St. Lawrence Roasters', 'chloe@slroasters.example', '+1 (418) 555-0155', 'Canada', 'Quebec City', '88 Rue Saint-Paul, Quebec City, QC', 'Retail', 'Negotiation', 'Referral', 9500.00, '[DEMO RECORD] Reviewed proposal; discussing Q3 launch scope.', '2026-06-15', v_emp_id, '2026-05-24', true),
    ('LD-1002', 'Marcus Vance', 'Prairie Grid Energy', 'marcus@prairiegrid.example', '+1 (306) 555-0171', 'Canada', 'Saskatoon', '410 22nd St E, Saskatoon, SK', 'Enterprise', 'Interested', 'Inbound Inquiry', 14200.00, '[DEMO RECORD] Requested security & portal capabilities deck.', '2026-06-12', v_emp_id, '2026-06-01', true),
    ('LD-1003', 'Hannah Reid', 'Pacific Timber Craft', 'hannah@pacifictimber.example', '+1 (250) 555-0139', 'Canada', 'Victoria', '+720 Yates St, Victoria, BC', 'SMB', 'New Lead', 'Website Form', 4800.00, '[DEMO RECORD] Initial inquiry for product catalog.', '2026-06-18', v_emp_id, '2026-06-06', true)
  ON CONFLICT (lead_code) DO NOTHING;

  -- Demo Projects across Jan - Jun 2026
  INSERT INTO public.projects (
    project_code, name, client_id, description, category, assigned_date, start_date, deadline, delivery_date,
    priority, assigned_employee_id, amount, status, progress, notes, final_delivery_link, is_demo
  ) VALUES
    ('PRJ-0001', 'Harbourfront Portal Audit', v_c6, '[DEMO RECORD] Operations workflow and portal review.', 'Consulting', '2026-01-25', '2026-01-27', '2026-02-28', '2026-02-26', 'Normal', v_emp_id, 5400.00, 'Delivered', 100, '[DEMO RECORD] Delivered ahead of schedule.', 'https://deliverables.example/harbourfront-audit', true),
    ('PRJ-0002', 'Maple & Co. Brand Refresh', v_c1, '[DEMO RECORD] Visual identity system and digital brand guidelines.', 'Branding', '2026-02-04', '2026-02-06', '2026-06-18', NULL, 'High', v_emp_id, 8400.00, 'In Progress', 68, '[DEMO RECORD] Warmer colour palette exploration in progress.', NULL, true),
    ('PRJ-0003', 'Northline Insights Dashboard', v_c2, '[DEMO RECORD] Accessible customer analytics dashboard.', 'Product Design', '2026-03-12', '2026-03-15', '2026-06-26', NULL, 'Normal', v_emp_id, 12000.00, 'Under Review', 84, '[DEMO RECORD] Product team reviewing export states.', NULL, true),
    ('PRJ-0004', 'Juniper Patient Guide', v_c3, '[DEMO RECORD] Plain-language patient onboarding and care guide.', 'Content', '2026-04-02', '2026-04-05', '2026-06-20', NULL, 'Normal', v_emp_id, 4800.00, 'Waiting for Client', 52, '[DEMO RECORD] Clinical edits expected next week.', NULL, true),
    ('PRJ-0005', 'Atelier Seasonal Storefront', v_c4, '[DEMO RECORD] Seasonal storefront design and responsive build.', 'Web Design', '2026-01-19', '2026-01-20', '2026-04-30', '2026-04-29', 'Low', v_emp_id, 6200.00, 'Completed', 100, '[DEMO RECORD] Signed off by client.', 'https://deliverables.example/atelier-storefront', true),
    ('PRJ-0006', 'Cedar Peak Launch Toolkit', v_c5, '[DEMO RECORD] Launch campaign assets for summer collection.', 'Marketing', '2026-05-16', '2026-05-18', '2026-06-29', NULL, 'High', v_emp_id, 5600.00, 'Assigned', 20, '[DEMO RECORD] Retail banner sizing confirmed.', NULL, true)
  ON CONFLICT (project_code) DO NOTHING;

  SELECT id INTO v_p1 FROM public.projects WHERE project_code = 'PRJ-0001';
  SELECT id INTO v_p2 FROM public.projects WHERE project_code = 'PRJ-0002';
  SELECT id INTO v_p3 FROM public.projects WHERE project_code = 'PRJ-0003';
  SELECT id INTO v_p4 FROM public.projects WHERE project_code = 'PRJ-0004';
  SELECT id INTO v_p5 FROM public.projects WHERE project_code = 'PRJ-0005';
  SELECT id INTO v_p6 FROM public.projects WHERE project_code = 'PRJ-0006';

  -- Demo Project Updates
  IF NOT EXISTS (SELECT 1 FROM public.project_updates WHERE is_demo = true) THEN
    INSERT INTO public.project_updates (project_id, employee_id, status_before, status_after, progress_percent, update_text, is_demo, created_at)
    VALUES
      (v_p1, v_emp_id, 'Completed', 'Delivered', 100, '[DEMO RECORD] Final audit pack delivered to Halifax leadership team.', true, '2026-02-26T15:00:00Z'),
      (v_p5, v_emp_id, 'Under Review', 'Completed', 100, '[DEMO RECORD] Bilingual storefront approved and launched.', true, '2026-04-29T16:30:00Z'),
      (v_p3, v_emp_id, 'In Progress', 'Under Review', 84, '[DEMO RECORD] Shared staging build with Northline product team.', true, '2026-06-07T14:15:00Z'),
      (v_p2, v_emp_id, 'In Progress', 'In Progress', 68, '[DEMO RECORD] Prepared warm palette iteration for Maple & Co.', true, '2026-06-08T17:20:00Z');
  END IF;

  -- Demo Communication Logs (manual CRM records, NOT fake Gmail sync)
  IF NOT EXISTS (SELECT 1 FROM public.communication_logs WHERE is_demo = true) THEN
    INSERT INTO public.communication_logs (
      client_id, project_id, employee_id, communication_type, subject, description, occurred_at, follow_up_required, follow_up_date, is_demo
    ) VALUES
      (v_c6, v_p1, v_emp_id, 'Meeting', 'Q1 Portal Audit Kickoff', '[DEMO RECORD] Kickoff call with Halifax operations team.', '2026-01-26T14:00:00Z', false, NULL, true),
      (v_c1, v_p2, v_emp_id, 'Phone Call', 'Brand Guidelines Alignment', '[DEMO RECORD] Discussed typography and warmer secondary palette options.', '2026-02-18T16:15:00Z', false, NULL, true),
      (v_c2, v_p3, v_emp_id, 'Meeting', 'Analytics Filter Architecture', '[DEMO RECORD] Walked through export states and date range filtering.', '2026-03-22T18:00:00Z', false, NULL, true),
      (v_c4, v_p5, v_emp_id, 'Email', 'Storefront Launch Sign-off', '[DEMO RECORD] Manual CRM log of client sign-off prior to Phase 3 Gmail sync.', '2026-04-29T13:30:00Z', false, NULL, true),
      (v_c5, v_p6, v_emp_id, 'WhatsApp', 'Banner Dimension Confirmation', '[DEMO RECORD] Manual WhatsApp communication log confirming retail placement specs.', '2026-05-20T15:10:00Z', true, '2026-06-12', true),
      (v_c3, v_p4, v_emp_id, 'Phone Call', 'Clinical Copy Review Check-in', '[DEMO RECORD] Confirmed clinical reviewer edits expected next Tuesday.', '2026-06-04T15:45:00Z', true, '2026-06-11', true);
  END IF;

  -- Demo Follow-ups
  IF NOT EXISTS (SELECT 1 FROM public.follow_ups WHERE is_demo = true) THEN
    INSERT INTO public.follow_ups (
      client_id, project_id, assigned_employee_id, title, description, due_date, status, is_demo
    ) VALUES
      (v_c1, v_p2, v_emp_id, 'Send warm colour palette options', '[DEMO RECORD] Share updated brand palette concepts with Sophie.', '2026-06-11', 'Pending', true),
      (v_c3, v_p4, v_emp_id, 'Follow up on clinical review edits', '[DEMO RECORD] Check with Amara on annotated patient guide doc.', '2026-06-05', 'Pending', true),
      (v_c5, v_p6, v_emp_id, 'Confirm photography asset delivery', '[DEMO RECORD] Verify Cedar Peak product photography upload.', '2026-06-14', 'Pending', true),
      (v_c4, v_p5, v_emp_id, 'Post-launch 30-day check-in', '[DEMO RECORD] Confirm storefront performance metrics.', '2026-05-30', 'Completed', true);
  END IF;
END $$;
