import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import {
  buildShahAagamInternalMailDataset,
  SHAH_AAGAM_COLLEAGUES,
  SHAH_AAGAM_EMPLOYEE,
  seedShahAagamDemo,
} from '../data/shahAagamDemo2026.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PROJECT_ROOT = path.resolve(__dirname, '../..')

export function loadSeedEnvironment(rootDir = PROJECT_ROOT) {
  const envFiles = ['.env', '.env.local', '.env.demo']
  const loadedFiles = []
  for (const file of envFiles) {
    const fullPath = path.join(rootDir, file)
    if (fs.existsSync(fullPath)) {
      dotenv.config({ path: fullPath, override: file !== '.env' })
      loadedFiles.push(file)
    }
  }
  return loadedFiles
}

export function isLocalSupabaseHost(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim())
    const host = parsed.hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === 'host.docker.internal'
    )
  } catch {
    return false
  }
}

export function resolveDemoSeedTarget(envVars = process.env, { allowAuthorizedLiveDemo = false } = {}) {
  const dedicatedUrl = (envVars.DEMO_SUPABASE_URL || envVars.LOCAL_SUPABASE_URL || '').trim()
  const dedicatedKey = (
    envVars.DEMO_SUPABASE_SERVICE_ROLE_KEY ||
    envVars.LOCAL_SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim()

  if (dedicatedUrl) {
    if (!dedicatedKey) {
      return {
        ok: false,
        reason: 'DEMO_SUPABASE_URL / LOCAL_SUPABASE_URL is set without a matching *_SERVICE_ROLE_KEY.',
      }
    }
    return {
      ok: true,
      url: dedicatedUrl,
      serviceRoleKey: dedicatedKey,
      source: envVars.DEMO_SUPABASE_URL ? 'DEMO_SUPABASE_URL' : 'LOCAL_SUPABASE_URL',
    }
  }

  const defaultUrl = (envVars.SUPABASE_URL || '').trim()
  const defaultKey = (envVars.SUPABASE_SERVICE_ROLE_KEY || '').trim()

  if (!defaultUrl || !defaultKey || defaultUrl.includes('your-project-ref')) {
    return {
      ok: false,
      reason: 'No local or demo Supabase database is configured (set LOCAL_SUPABASE_URL / DEMO_SUPABASE_URL or point SUPABASE_URL to a local Postgres/Supabase instance).',
    }
  }

  if (!isLocalSupabaseHost(defaultUrl)) {
    let host = 'remote-host'
    try {
      host = new URL(defaultUrl).host
    } catch {
      // ignore parse failure
    }
    if (!allowAuthorizedLiveDemo) {
      return {
        ok: false,
        blockedProductionTarget: true,
        host,
        reason: `Refusing to seed demo data into remote Supabase project (${host}). Configure a local Supabase URL or explicit DEMO_SUPABASE_URL / LOCAL_SUPABASE_URL instead.`,
      }
    }
    return {
      ok: true,
      url: defaultUrl,
      serviceRoleKey: defaultKey,
      source: 'SUPABASE_URL (authorized live demo)',
    }
  }

  return {
    ok: true,
    url: defaultUrl,
    serviceRoleKey: defaultKey,
    source: 'SUPABASE_URL (local)',
  }
}

function parseArgs(argv = []) {
  return {
    dryRun: argv.includes('--dry-run'),
    confirmed: argv.includes('--confirm-demo-seed'),
    allowAuthorizedLiveDemo: argv.includes('--allow-authorized-live-shah-aagam-demo'),
  }
}

function buildDryRunDataset() {
  const shahMailbox = {
    id: '00000000-0000-4000-8000-000000000001',
    user_id: '00000000-0000-4000-8000-000000000002',
    display_name: SHAH_AAGAM_EMPLOYEE.full_name,
    email_address: SHAH_AAGAM_EMPLOYEE.email,
    status: 'active',
  }
  const colleagueMailboxesByEmail = {}
  let idx = 10
  for (const col of Object.values(SHAH_AAGAM_COLLEAGUES)) {
    idx += 1
    colleagueMailboxesByEmail[col.email] = {
      id: `00000000-0000-4000-8000-${String(idx).padStart(12, '0')}`,
      user_id: `00000000-0000-4000-8000-${String(idx + 100).padStart(12, '0')}`,
      display_name: col.full_name,
      email_address: col.email,
      status: 'active',
    }
  }
  return buildShahAagamInternalMailDataset({ shahMailbox, colleagueMailboxesByEmail })
}

async function main() {
  const loadedFiles = loadSeedEnvironment()
  const { dryRun, confirmed, allowAuthorizedLiveDemo } = parseArgs(process.argv.slice(2))

  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    console.error('❌ Refusing to run demo seeder in production / Vercel environment.')
    process.exit(1)
  }

  if (dryRun) {
    const dataset = buildDryRunDataset()
    console.log(`✅ Dry-run preview for Shah Aagam 2026 internal employee mail (env files: ${loadedFiles.join(', ') || 'none'}):`)
    console.log(`   Employee: ${SHAH_AAGAM_EMPLOYEE.full_name} <${SHAH_AAGAM_EMPLOYEE.email}> (role=${SHAH_AAGAM_EMPLOYEE.role})`)
    console.log(`   Threads: ${dataset.threads.length}, Messages: ${dataset.messages.length}, Mailbox items: ${dataset.mailboxItems.length}`)
    for (const th of dataset.threads) {
      console.log(
        `   - ${th.monthKey} | ${th.subject} | ${th.sent_at} (${SHAH_AAGAM_EMPLOYEE.email}) -> ${th.reply_at} (${th.colleague_email})`
      )
    }
    return
  }

  if (!confirmed) {
    console.error(
      '❌ Safety guard: pass --confirm-demo-seed to write demonstration data to your configured local/demo database, or --dry-run to preview without writing.'
    )
    process.exit(1)
  }

  const target = resolveDemoSeedTarget(process.env, { allowAuthorizedLiveDemo })
  if (!target.ok) {
    console.error(`❌ Database insertion blocked: ${target.reason}`)
    process.exit(1)
  }

  const host = (() => {
    try {
      return new URL(target.url).host
    } catch {
      return 'unknown-host'
    }
  })()

  console.log(`Seeding Shah Aagam 2026 internal employee conversations into ${host} (via ${target.source})...`)
  const db = createClient(target.url, target.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const result = await seedShahAagamDemo(db, { dryRun: false })
  console.log(
    `✅ Seeded ${result.threads_count} internal threads, ${result.messages_count} messages, ${result.mailbox_items_count} mailbox items, and ${result.deliveries_count} deliveries for Shah Aagam (user_id=${result.shah_user_id}, mailbox_id=${result.shah_mailbox_id}).`
  )
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename

if (isDirectExecution) {
  main().catch((err) => {
    console.error('❌ Demo seed failed:', err.message)
    process.exit(1)
  })
}
