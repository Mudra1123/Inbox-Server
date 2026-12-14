import { z } from 'zod'

export const CLIENT_STATUSES = ['Lead', 'Contacted', 'Interested', 'Active', 'Inactive', 'Archived']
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
  z.number().nonnegative().nullable().optional()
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
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date must be YYYY-MM-DD'),
  status: z.enum(FOLLOW_UP_STATUSES).default('Pending'),
  is_demo: z.boolean().optional().default(false),
})

export const followUpUpdateSchema = followUpCreateSchema.partial()

export const userCreateSchema = z.object({
  email: z.string().trim().email(),
  full_name: z.string().trim().min(2),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  job_title: optionalText,
})

export const userUpdateSchema = z.object({
  full_name: z.string().trim().min(2).optional(),
  job_title: optionalText,
  is_active: z.boolean().optional(),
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
