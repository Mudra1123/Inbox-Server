import { createClient } from '@supabase/supabase-js'
import { env, isSupabaseConfigured } from './env.js'

let adminClient = null

export function getSupabaseAdmin() {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase environment variables are not configured. Copy .env.example to .env and set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY.')
  }
  if (!adminClient) {
    adminClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  }
  return adminClient
}

export function createUserSupabaseClient(accessToken) {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase environment variables are not configured.')
  }
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })
}

export function createPublicSupabaseClient() {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase environment variables are not configured.')
  }
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })
}
