export const initialClients = [
  { id: 'CL-1042', name: 'Sophie Martin', company: 'Maple & Co. Studio', email: 'sophie@mapleco.example', city: 'Toronto', country: 'Canada', phone: '+1 (416) 555-0142', added: '2026-01-08', notes: 'Demo record · Brand and web projects', status: 'Active' },
  { id: 'CL-1043', name: 'Ethan Chen', company: 'Northline Analytics', email: 'ethan@northline.example', city: 'Vancouver', country: 'Canada', phone: '+1 (604) 555-0188', added: '2026-02-13', notes: 'Demo record · Product design partner', status: 'Active' },
  { id: 'CL-1044', name: 'Amara Singh', company: 'Juniper Health', email: 'amara@juniperhealth.example', city: 'Ottawa', country: 'Canada', phone: '+1 (613) 555-0116', added: '2026-03-04', notes: 'Demo record · Healthcare communications', status: 'Active' },
  { id: 'CL-1045', name: 'Noah Tremblay', company: 'Atelier Laurent', email: 'noah@atelierlaurent.example', city: 'Montreal', country: 'Canada', phone: '+1 (514) 555-0127', added: '2026-04-21', notes: 'Demo record · French and English materials', status: 'Active' },
  { id: 'CL-1046', name: 'Olivia Brooks', company: 'Cedar Peak Goods', email: 'olivia@cedarpeak.example', city: 'Calgary', country: 'Canada', phone: '+1 (403) 555-0193', added: '2026-05-11', notes: 'Demo record · E-commerce', status: 'Prospect' },
]

export const initialProjects = [
  { id: 'PRJ-0261', name: 'Maple & Co. brand refresh', client: 'Maple & Co. Studio', clientId: 'CL-1042', category: 'Branding', status: 'In Progress', priority: 'High', assigned: '2026-02-04', deadline: '2026-06-18', owner: 'Avery Wilson', progress: 68, budget: '$8,400', description: 'Refresh of the visual identity system and digital brand guidelines.' },
  { id: 'PRJ-0262', name: 'Northline insights dashboard', client: 'Northline Analytics', clientId: 'CL-1043', category: 'Product design', status: 'Under Review', priority: 'Normal', assigned: '2026-03-12', deadline: '2026-06-26', owner: 'Jordan Lee', progress: 84, budget: '$12,000', description: 'A clear, accessible analytics dashboard for the Northline customer team.' },
  { id: 'PRJ-0263', name: 'Juniper patient guide', client: 'Juniper Health', clientId: 'CL-1044', category: 'Content', status: 'Waiting for Client', priority: 'Normal', assigned: '2026-04-02', deadline: '2026-06-20', owner: 'Maya Patel', progress: 52, budget: '$4,800', description: 'Plain-language patient onboarding and care guide.' },
  { id: 'PRJ-0264', name: 'Atelier seasonal storefront', client: 'Atelier Laurent', clientId: 'CL-1045', category: 'Web design', status: 'Completed', priority: 'Low', assigned: '2026-01-19', deadline: '2026-04-30', owner: 'Avery Wilson', progress: 100, budget: '$6,200', description: 'Seasonal storefront design and responsive implementation.' },
  { id: 'PRJ-0265', name: 'Cedar Peak launch toolkit', client: 'Cedar Peak Goods', clientId: 'CL-1046', category: 'Marketing', status: 'Assigned', priority: 'High', assigned: '2026-05-16', deadline: '2026-06-29', owner: 'Jordan Lee', progress: 18, budget: '$5,600', description: 'Launch-ready campaign assets for a new product line.' },
]

export const emails = [
  { id: 'em-1', thread: 'th-maple-01', client: 'Maple & Co. Studio', initials: 'MC', color: 'coral', from: 'Sophie Martin', email: 'sophie@mapleco.example', subject: 'Re: Brand refresh — first concepts', preview: 'The direction feels right. Could we explore one warmer colour option?', body: 'Hi Avery,\n\nThanks for sharing the first concepts. The overall direction feels right, and our team especially likes the simplified wordmark. Could we explore one warmer colour option alongside the current palette before our review?\n\nI have added a few notes to the attached brief. Looking forward to seeing the next round.\n\nBest,\nSophie', date: '2026-06-09T14:32:00', folder: 'Inbox', unread: true, starred: true, attachments: ['brand-feedback.pdf'] },
  { id: 'em-2', thread: 'th-northline-02', client: 'Northline Analytics', initials: 'NA', color: 'blue', from: 'Ethan Chen', email: 'ethan@northline.example', subject: 'Dashboard handoff and review', preview: 'I have shared the latest build with the product team for review.', body: 'Hello Jordan,\n\nI have shared the latest dashboard build with our product team for review. The date filters and export states look good from our side. We will collect final feedback by Friday and send one consolidated list.\n\nThanks,\nEthan', date: '2026-06-09T12:05:00', folder: 'Inbox', unread: true, starred: false, attachments: [] },
  { id: 'em-3', thread: 'th-juniper-03', client: 'Juniper Health', initials: 'JH', color: 'green', from: 'Amara Singh', email: 'amara@juniperhealth.example', subject: 'Patient guide — content review', preview: 'Our clinical reviewer has a few small edits for the care section.', body: 'Hi Maya,\n\nOur clinical reviewer has a few small edits for the care section. I have attached the annotated document. The rest of the guide is approved from our side.\n\nWould it be possible to incorporate these by next Tuesday?\n\nRegards,\nAmara', date: '2026-06-08T16:48:00', folder: 'Inbox', unread: false, starred: false, attachments: ['care-section-comments.docx'] },
  { id: 'em-4', thread: 'th-maple-01', client: 'Maple & Co. Studio', initials: 'MC', color: 'coral', from: 'You', email: 'avery@company.example', subject: 'Brand refresh — first concepts', preview: 'Sharing the first creative directions for your review.', body: 'Hi Sophie,\n\nSharing the first creative directions for your review. We have included the updated wordmark, a type system, and two palette explorations. Please let us know which direction feels closest to the brand you have in mind.\n\nWarmly,\nAvery', date: '2026-06-07T10:14:00', folder: 'Sent', unread: false, starred: false, attachments: ['concept-directions.pdf'] },
  { id: 'em-5', thread: 'th-atelier-04', client: 'Atelier Laurent', initials: 'AL', color: 'purple', from: 'Noah Tremblay', email: 'noah@atelierlaurent.example', subject: 'Storefront approved — thank you!', preview: 'The new storefront is live. Thanks to the whole team for a smooth launch.', body: 'Bonjour Avery,\n\nThe new storefront is live and everything looks excellent. Thank you to the whole team for making the launch so smooth. We are happy to mark the project as delivered.\n\nMerci,\nNoah', date: '2026-06-06T09:22:00', folder: 'Inbox', unread: false, starred: true, attachments: [] },
  { id: 'em-6', thread: 'th-cedar-05', client: 'Cedar Peak Goods', initials: 'CP', color: 'gold', from: 'Olivia Brooks', email: 'olivia@cedarpeak.example', subject: 'Launch toolkit — a few questions', preview: 'Could you confirm the image dimensions for the retail banners?', body: 'Hi Jordan,\n\nCould you confirm the image dimensions for the retail banners? We are preparing the product photography this week and want to make sure the exports will fit the placements.\n\nThank you,\nOlivia', date: '2026-06-05T11:40:00', folder: 'Inbox', unread: false, starred: false, attachments: [] },
]

export const monthlyEmail = [
  { month: 'Jan', incoming: 42, outgoing: 36 },
  { month: 'Feb', incoming: 51, outgoing: 43 },
  { month: 'Mar', incoming: 63, outgoing: 57 },
  { month: 'Apr', incoming: 58, outgoing: 62 },
  { month: 'May', incoming: 72, outgoing: 68 },
  { month: 'Jun', incoming: 84, outgoing: 76 },
]

export const monthlyProjects = [
  { month: 'Jan', assigned: 3, completed: 2 },
  { month: 'Feb', assigned: 4, completed: 3 },
  { month: 'Mar', assigned: 5, completed: 4 },
  { month: 'Apr', assigned: 4, completed: 3 },
  { month: 'May', assigned: 6, completed: 4 },
  { month: 'Jun', assigned: 7, completed: 5 },
]
