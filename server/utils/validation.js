import { z } from 'zod'

export const CLIENT_STATUSES = [
  'New Lead',
  'Lead',
  'Contacted',
  'Interested',
  'Negotiation',
  'Converted',
  'Active',
  'Inactive',
  'Archived',
]
export const LEAD_STATUSES = ['New Lead', 'Contacted', 'Interested', 'Negotiation', 'Converted', 'Active Client']
export const PROJECT_STATUSES = [
  'New',
  'Assigned',
  'In Progress',
  'Waiting for Client',
  'Under Review',
  'Revision Required',
  'Completed',
  'Delivered',
  'On Hold',
  'Cancelled',
]
export const PROJECT_PRIORITIES = ['Low', 'Normal', 'High', 'Urgent']
export const COMMUNICATION_TYPES = ['Email', 'Phone Call', 'Meeting', 'WhatsApp', 'Other']
export const FOLLOW_UP_STATUSES = ['Pending', 'Completed', 'Cancelled']
export const FOLLOW_UP_ITEM_TYPES = ['follow_up', 'task', 'meeting_follow_up']

const emptyToNull = (val) => (typeof val === 'string' && val.trim() === '' ? null : val)

const optionalEmail = z.preprocess(
  emptyToNull,
  z.string().trim().email('Invalid email address').nullable().optional()
)

const optionalDate = z.preprocess(
  emptyToNull,
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD').nullable().optional()
)

const optionalUuid = z.preprocess(
  emptyToNull,
  z.string().uuid('Invalid UUID').nullable().optional()
)

const optionalText = z.preprocess(emptyToNull, z.string().trim().nullable().optional())

const optionalNumber = z.preprocess(
  (val) => (val === '' || val === null || val === undefined ? null : Number(val)),
  z.number().finite('Estimated value must be a valid number').nonnegative('Estimated value cannot be negative').nullable().optional()
)

export const clientCreateSchema = z.object({
  name: z.string().trim().min(2, 'Client name is required'),
  company_name: z.string().trim().min(2, 'Company name is required'),
  email: z.string().trim().email('Valid email address is required').transform((v) => v.toLowerCase()),
  alternative_email: optionalEmail,
  country: z.string().trim().min(2).default('Canada'),
  city: optionalText,
  phone: optionalText,
  company_address: optionalText,
  client_type: z.string().trim().min(2).default('Corporate'),
  status: z.enum(CLIENT_STATUSES).default('Active'),
  lead_source: optionalText,
  estimated_value: optionalNumber,
  follow_up_date: optionalDate,
  date_added: optionalDate,
  assigned_employee_id: optionalUuid,
  internal_notes: optionalText,
  is_demo: z.boolean().optional().default(false),
})

export const clientUpdateSchema = clientCreateSchema.partial()

export const leadCreateSchema = z.object({
  contact_name: z.string().trim().min(2, 'Contact name is required'),
  company_name: z.string().trim().min(2, 'Company name is required'),
  email: z.string().trim().email('Valid email address is required').transform((v) => v.toLowerCase()),
  alternative_email: optionalEmail,
  phone: optionalText,
  country: z.string().trim().min(2).default('Canada'),
  city: optionalText,
  company_address: optionalText,
  client_type: z.string().trim().min(2).default('Corporate'),
  status: z.enum(LEAD_STATUSES).default('New Lead'),
  source: optionalText,
  estimated_value: optionalNumber,
  communication_notes: optionalText,
  follow_up_date: optionalDate,
  assigned_employee_id: optionalUuid,
  date_added: optionalDate,
  is_demo: z.boolean().optional().default(false),
})

export const leadUpdateSchema = leadCreateSchema.partial()

const optionalHttpUrl = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .url('Delivery link must be a valid URL')
    .refine((val) => /^https?:\/\//i.test(val), 'Delivery link must start with http:// or https://')
    .nullable()
    .optional()
)

export const projectCreateSchema = z.object({
  name: z.string().trim().min(2, 'Project name is required'),
  client_id: z.string().uuid('Client is required'),
  description: optionalText,
  category: z.string().trim().min(1).default('General'),
  assigned_date: optionalDate,
  start_date: optionalDate,
  deadline: optionalDate,
  delivery_date: optionalDate,
  priority: z.enum(PROJECT_PRIORITIES).default('Normal'),
  assigned_employee_id: optionalUuid,
  amount: optionalNumber,
  status: z.enum(PROJECT_STATUSES).default('New'),
  progress: z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? 0 : Number(v)),
    z.number().int().min(0).max(100)
  ),
  notes: optionalText,
  final_delivery_link: optionalHttpUrl,
  is_demo: z.boolean().optional().default(false),
})

export const projectUpdateSchema = projectCreateSchema.partial()

export const projectProgressUpdateSchema = z.object({
  update_text: z.string().trim().min(2, 'Update note is required'),
  status_after: z.enum(PROJECT_STATUSES).optional(),
  progress_percent: z.number().int().min(0).max(100).optional(),
  delivery_date: optionalDate,
  final_delivery_link: optionalHttpUrl,
})

export const communicationCreateSchema = z.object({
  client_id: z.string().uuid('Client is required'),
  project_id: optionalUuid,
  employee_id: optionalUuid,
  communication_type: z.enum(COMMUNICATION_TYPES),
  subject: z.string().trim().min(2, 'Subject is required'),
  description: z.string().trim().min(2, 'Description is required'),
  occurred_at: z.string().optional(),
  follow_up_required: z.boolean().optional().default(false),
  follow_up_date: optionalDate,
  conversation_id: optionalUuid,
  is_demo: z.boolean().optional().default(false),
})

export const communicationUpdateSchema = communicationCreateSchema.partial()

export const followUpCreateSchema = z.object({
  client_id: z.string().uuid('Client is required'),
  project_id: optionalUuid,
  communication_log_id: optionalUuid,
  assigned_employee_id: optionalUuid,
  title: z.string().trim().min(2, 'Follow-up title is required'),
  description: optionalText,
  item_type: z.enum(FOLLOW_UP_ITEM_TYPES).optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date must be YYYY-MM-DD'),
  status: z.enum(FOLLOW_UP_STATUSES).default('Pending'),
  is_demo: z.boolean().optional().default(false),
})

export const followUpUpdateSchema = followUpCreateSchema.partial()

export const COMPANY_EMAIL_DOMAIN = 'tejaskpai.com'

export const companyEmailSchema = z
  .string()
  .trim()
  .email('Valid email address is required')
  .transform((v) => v.toLowerCase())
  .refine(
    (v) => /^[a-z0-9._-]+@tejaskpai\.com$/.test(v),
    `Company email must use @${COMPANY_EMAIL_DOMAIN} (personal @gmail.com or external domains are not allowed).`
  )

const optionalPortalId = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, 'Portal ID must be 3–32 characters (letters, numbers, ".", "_", "-") and start with a letter or number.')
    .nullable()
    .optional()
)

const optionalPersonalEmail = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .email('Valid personal email address is required')
    .transform((v) => v.toLowerCase())
    .nullable()
    .optional()
)

const strongSetupPasswordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be 128 characters or fewer')
  .refine((val) => /[a-z]/.test(val) && /[A-Z]/.test(val) && /[0-9]/.test(val), {
    message: 'Password must include uppercase, lowercase, and numeric characters.',
  })

export const userCreateSchema = z
  .object({
    email: companyEmailSchema,
    full_name: z.string().trim().min(2),
    password: strongSetupPasswordSchema.optional(),
    job_title: optionalText,
    portal_id: optionalPortalId,
    personal_email: optionalPersonalEmail,
    is_active: z.boolean().optional().default(false),
    provision_mailbox: z.boolean().optional(),
  })
  .refine(
    (d) => !d.personal_email || d.personal_email !== d.email,
    { message: 'Personal email must be different from the company @tejaskpai.com address.', path: ['personal_email'] }
  )

const optionalPassword = z.preprocess(
  emptyToNull,
  strongSetupPasswordSchema.nullable().optional()
)

export const userUpdateSchema = z
  .object({
    email: companyEmailSchema.optional(),
    full_name: z.string().trim().min(2).optional(),
    job_title: optionalText,
    is_active: z.boolean().optional(),
    password: optionalPassword,
    portal_id: optionalPortalId,
    personal_email: optionalPersonalEmail,
  })
  .refine((data) => Object.entries(data).some(([, v]) => v !== undefined), {
    message: 'At least one user field must be provided',
  })

export const authLoginSchema = z.object({
  identifier: z.string().trim().min(2, 'Portal ID or email is required').max(160),
  password: z.string().min(1, 'Password is required').max(256),
})

export const clientEmailLookupSchema = z.object({
  email: z.string().trim().email('Valid email address is required').max(254).transform((v) => v.toLowerCase()),
})

export const authCompleteSetupSchema = z
  .object({
    token: z.string().trim().min(16, 'Invalid setup token').max(256),
    password: strongSetupPasswordSchema,
    confirm_password: z.string().min(1, 'Please confirm your password'),
  })
  .refine((d) => d.password === d.confirm_password, {
    message: 'Password confirmation does not match.',
    path: ['confirm_password'],
  })

export const authChangePasswordSchema = z
  .object({
    current_password: z.string().min(1).max(256).optional(),
    new_password: strongSetupPasswordSchema,
    confirm_password: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    message: 'Password confirmation does not match.',
    path: ['confirm_password'],
  })

export const profileSelfUpdateSchema = z
  .object({
    full_name: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120).optional(),
    personal_email: optionalPersonalEmail,
  })
  .refine((data) => Object.entries(data).some(([, v]) => v !== undefined), {
    message: 'At least one profile field must be provided',
  })

export const mailboxProvisionSchema = z.object({
  user_id: z.string().uuid('Target workspace user ID is required'),
  local_part: z.string().trim().min(2, 'Mailbox username must be at least 2 characters').max(64),
  display_name: optionalText,
  account_type: z.enum(['admin', 'employee', 'student']).optional(),
  domain: optionalText,
  quota_bytes: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
    z.number().int().positive('Quota must be positive').optional()
  ),
})

export const mailboxStatusUpdateSchema = z.object({
  status: z.enum(['active', 'suspended', 'revoked']),
})

export const mailboxQuotaUpdateSchema = z.object({
  quota_bytes: z.preprocess(
    (v) => Number(v),
    z.number().int().positive('quota_bytes must be a positive integer')
  ),
})

const emailStringArray = z.array(z.string().trim().min(1)).max(50).optional()

export const mailDraftSaveSchema = z.object({
  to_emails: emailStringArray.default([]),
  cc_emails: emailStringArray.default([]),
  bcc_emails: emailStringArray.default([]),
  subject: z.string().max(300).optional(),
  body_text: z.string().max(500000).optional().default(''),
  body_html: z.string().max(500000).nullable().optional(),
  parent_message_id: optionalUuid,
})

export const mailSendSchema = z.object({
  draft_message_id: optionalUuid,
  parent_message_id: optionalUuid,
  client_request_id: optionalText,
  to_emails: emailStringArray,
  cc_emails: emailStringArray,
  bcc_emails: emailStringArray,
  subject: z.string().max(300).optional(),
  body_text: z.string().max(500000).optional(),
  body_html: z.string().max(500000).nullable().optional(),
  include_signature: z.boolean().optional(),
})

export const mailAttachmentPrepareSchema = z.object({
  original_name: z.string().trim().min(1, 'File name is required').max(255),
  mime_type: optionalText,
  expected_size_bytes: z.preprocess(
    (v) => Number(v),
    z.number().int().positive('expected_size_bytes must be a positive integer')
  ),
})

export const mailAttachmentFinalizeSchema = z.object({
  reservation_id: z.string().uuid('Valid reservation_id is required'),
  storage_path: z.string().trim().min(1, 'storage_path is required').max(512),
  original_name: z.string().trim().min(1).max(255).optional(),
  mime_type: optionalText,
  checksum_sha256: optionalText,
})

export const mailItemStateUpdateSchema = z
  .object({
    folder: z.enum(['Inbox', 'Sent', 'Drafts', 'Trash']).optional(),
    is_unread: z.boolean().optional(),
    is_starred: z.boolean().optional(),
    is_archived: z.boolean().optional(),
    restore: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one state field must be provided',
  })

export function validateBody(schema, payload) {
  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const message = first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Validation failed'
    return { error: message, issues: parsed.error.issues }
  }
  return { data: parsed.data }
}
