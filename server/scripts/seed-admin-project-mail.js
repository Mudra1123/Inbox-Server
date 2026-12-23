import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { seedAdminEmployeeProjectMail } from '../data/adminEmployeeProjectMailSeed.js'
import { loadSeedEnvironment, resolveDemoSeedTarget } from './seed-shah-aagam-demo.js'

const __filename = fileURLToPath(import.meta.url)

function parseArgs(argv = []) {
  return {
    dryRun: argv.includes('--dry-run'),
    confirmed: argv.includes('--confirm-seed'),
    allowAuthorizedLiveSeed: argv.includes('--allow-authorized-live-mail-seed'),
  }
}

async function main() {
  const loadedFiles = loadSeedEnvironment()
  const { dryRun, confirmed, allowAuthorizedLiveSeed } = parseArgs(process.argv.slice(2))

  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    console.error('❌ Refusing to run admin project mail seeder in production / Vercel environment.')
    process.exit(1)
  }

  if (!dryRun && !confirmed) {
    console.error('❌ Safety guard: pass --confirm-seed to write admin project conversations, or --dry-run to preview.')
    process.exit(1)
  }

  const target = resolveDemoSeedTarget(process.env, { allowAuthorizedLiveDemo: allowAuthorizedLiveSeed })
  if (!target.ok) {
    console.error(`❌ Database operation blocked: ${target.reason}`)
    process.exit(1)
  }

  const db = createClient(target.url, target.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const result = await seedAdminEmployeeProjectMail(db, { dryRun })
  if (dryRun) {
    console.log(
      `✅ Dry-run preview (env files: ${loadedFiles.join(', ') || 'none'}): ` +
        `${result.threads_count} threads (${result.redo_threads_count} REDO), ` +
        `${result.messages_count} messages, ${result.mailbox_items_count} mailbox items for ${result.admin_mailbox_email}.`
    )
    for (const th of result.dataset.threads) {
      console.log(`   - ${th.monthKey} | ${th.employeeEmail} | ${th.isRedo ? '[REDO] ' : ''}${th.subject} (${th.turnCount} msgs)`)
    }
    return
  }

  console.log(
    `✅ Seeded Admin <-> Employee project mail (admin_mailbox=${result.admin_mailbox_email}, provisioned_now=${result.admin_mailbox_provisioned}): ` +
      `${result.threads_count} threads (${result.redo_threads_count} REDO), ${result.messages_count} messages, ${result.mailbox_items_count} items, ${result.deliveries_count} deliveries.`
  )
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename

if (isDirectExecution) {
  main().catch((err) => {
    console.error('❌ Admin project mail seed failed:', err.message)
    process.exit(1)
  })
}
