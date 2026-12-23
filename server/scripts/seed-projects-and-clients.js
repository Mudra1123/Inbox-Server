import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { seedPortalProjectsAndClients } from '../data/portalProjectsAndClientsSeed.js'
import { loadSeedEnvironment, resolveDemoSeedTarget } from './seed-shah-aagam-demo.js'

const __filename = fileURLToPath(import.meta.url)

function parseArgs(argv = []) {
  return {
    dryRun: argv.includes('--dry-run'),
    confirmed: argv.includes('--confirm-seed'),
    allowAuthorizedLiveSeed: argv.includes('--allow-authorized-live-crm-seed'),
  }
}

async function main() {
  const loadedFiles = loadSeedEnvironment()
  const { dryRun, confirmed, allowAuthorizedLiveSeed } = parseArgs(process.argv.slice(2))

  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    console.error('❌ Refusing to run CRM seed script in production / Vercel environment.')
    process.exit(1)
  }

  if (!dryRun && !confirmed) {
    console.error('❌ Safety guard: pass --confirm-seed to write clients/projects, or --dry-run to preview.')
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

  const result = await seedPortalProjectsAndClients(db, { dryRun })
  if (dryRun) {
    console.log(
      `✅ Dry-run preview (env files: ${loadedFiles.join(', ') || 'none'}): ${result.employees_covered} active employees covered, ${result.clients_planned} clients, ${result.projects_planned} projects.`
    )
    for (const p of result.plans) {
      console.log(`   - ${p.employeeEmail} -> ${p.client.company_name} (${p.projects.map((x) => x.name).join(' | ')})`)
    }
    return
  }

  console.log(
    `✅ Seeded CRM projects & clients (${result.employees_covered} active employees): ` +
      `clients created=${result.clients_created} (reused=${result.clients_reused}), ` +
      `projects created=${result.projects_created} (reused=${result.projects_reused}), ` +
      `updates created=${result.updates_created}.`
  )
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename

if (isDirectExecution) {
  main().catch((err) => {
    console.error('❌ CRM projects & clients seed failed:', err.message)
    process.exit(1)
  })
}
