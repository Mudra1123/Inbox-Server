import { env, isSupabaseConfigured } from './config/env.js'
import { createApp } from './app.js'

const app = createApp()

app.listen(env.port, () => {
  console.log(`TEJASKP AI SOFTWARE CRM API listening on http://localhost:${env.port}`)
  console.log(`Supabase configured: ${isSupabaseConfigured() ? 'YES' : 'NO (copy .env.example to .env)'}`)
})
