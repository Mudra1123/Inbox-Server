import { env, isSupabaseConfigured } from '../config/env.js'
import { getSupabaseAdmin } from '../config/supabase.js'

const REQUIRED_TABLES = [
  'users',
  'clients',
  'leads',
  'conversations',
  'emails',
  'email_attachments',
  'projects',
  'project_updates',
  'project_email_links',
  'communication_logs',
  'follow_ups',
  'project_documents',
  'activity_logs',
  'email_sync_history',
]

async function main() {
  console.log('Checking Supabase configuration...')
  if (!isSupabaseConfigured()) {
    console.error('❌ Supabase is not configured. Copy .env.example to .env and fill in SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY.')
    process.exit(1)
  }

  const supabase = getSupabaseAdmin()
  let allOk = true

  for (const table of REQUIRED_TABLES) {
    const { count, status, error } = await supabase.from(table).select('*', { count: 'exact' }).limit(1)
    if (error) {
      console.error(`❌ Table "${table}" failed:`, error.message || `HTTP ${status}`)
      allOk = false
    } else {
      console.log(`✓ Table "${table}" reachable (${count ?? 0} rows)`)
    }
  }

  const { data: buckets, error: bucketErr } = await supabase.storage.listBuckets()
  if (bucketErr) {
    console.error('❌ Storage check failed:', bucketErr.message)
    allOk = false
  } else {
    const hasBucket = (buckets || []).some((b) => b.id === env.storageBucket || b.name === env.storageBucket)
    if (hasBucket) {
      console.log(`✓ Storage bucket "${env.storageBucket}" exists`)
    } else {
      console.error(`❌ Storage bucket "${env.storageBucket}" not found. Run supabase/migrations/002_rls_and_storage.sql.`)
      allOk = false
    }
  }

  if (!allOk) process.exit(1)
  console.log('✅ All 14 Supabase tables and storage bucket verified!')
}

main().catch((err) => {
  console.error('❌ Verification failed:', err.message)
  process.exit(1)
})
