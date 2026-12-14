import { useState } from 'react'
import { ArrowRight, Lock, Mail, ShieldCheck, User, UserPlus } from 'lucide-react'
import { supabase } from '../lib/supabase'

export async function authenticateWorkspaceUser({
  email,
  password,
  supabaseClient,
  fetchUserProfile,
  onBeforeLogin,
  onLoginRejected,
  onAuthenticated,
}) {
  if (onBeforeLogin) onBeforeLogin()

  const { data, error: signInError } = await supabaseClient.auth.signInWithPassword({
    email: email.trim(),
    password,
  })
  if (signInError) {
    if (onLoginRejected) onLoginRejected()
    throw signInError
  }

  const accessToken = data?.session?.access_token
  if (!accessToken) {
    if (onLoginRejected) onLoginRejected()
    throw new Error('Authentication session could not be established.')
  }

  let mePayload = null
  try {
    if (fetchUserProfile) {
      mePayload = await fetchUserProfile(accessToken)
    } else {
      const apiBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')
      const meResp = await fetch(`${apiBase}/auth/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      const meJson = await meResp.json().catch(() => null)
      if (!meResp.ok) {
        throw new Error(meJson?.error || 'Unable to verify workspace account status.')
      }
      mePayload = meJson
    }
  } catch (profileErr) {
    await supabaseClient.auth.signOut().catch(() => {})
    if (onLoginRejected) onLoginRejected()
    throw profileErr
  }

  const actualUser = mePayload?.user
  if (!actualUser || !actualUser.is_active) {
    await supabaseClient.auth.signOut().catch(() => {})
    if (onLoginRejected) onLoginRejected()
    throw new Error('Your account is pending activation or has been deactivated.')
  }

  if (onAuthenticated) {
    await onAuthenticated(data.session, actualUser)
  }
  return { session: data.session, user: actualUser }
}

export function AuthGate({
  onAuthenticated,
  onBeforeLogin,
  onLoginRejected,
  initialError = '',
  supabaseClient = supabase,
  fetchUserProfile,
}) {
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  if (!supabaseClient) {
    return (
      <div className="auth-shell">
        <div className="auth-card auth-setup-card">
          <div className="brand auth-brand">
            <div className="brand-mark"><span /></div>
            <span className="brand-name">northstar<span className="brand-dot">.</span></span>
          </div>
          <span className="eyebrow">PHASE 2 · SUPABASE SETUP REQUIRED</span>
          <h1>Connect your Supabase project</h1>
          <p className="auth-subtitle">
            Phase 2 uses real Supabase Auth, PostgreSQL, and Storage. Configure your local <code>.env</code> file before signing in.
          </p>
          <div className="setup-steps">
            <div className="setup-step">
              <strong>1. Create <code>.env</code> from <code>.env.example</code></strong>
              <p>Add <code>SUPABASE_URL</code>, <code>SUPABASE_ANON_KEY</code>, <code>SUPABASE_SERVICE_ROLE_KEY</code> (backend only), <code>VITE_SUPABASE_URL</code>, and <code>VITE_SUPABASE_ANON_KEY</code>.</p>
            </div>
            <div className="setup-step">
              <strong>2. Run database migrations</strong>
              <p>Execute <code>supabase/migrations/001_phase2_schema.sql</code> and <code>supabase/migrations/002_rls_and_storage.sql</code> in your Supabase SQL Editor.</p>
            </div>
            <div className="setup-step">
              <strong>3. Optional demo dataset</strong>
              <p>Run <code>supabase/seed_demo.sql</code> to load clearly-flagged Canadian demo records (Jan–Jun 2026), then restart the dev server.</p>
            </div>
          </div>
          <div className="demo-note inline-note">
            <ShieldCheck size={14} /> Confidential records are protected by Supabase Auth and PostgreSQL Row Level Security. Service-role keys are never exposed in frontend code.
          </div>
        </div>
      </div>
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setLoading(true)
    try {
      if (mode === 'login') {
        await authenticateWorkspaceUser({
          email,
          password,
          supabaseClient,
          fetchUserProfile,
          onBeforeLogin,
          onLoginRejected,
          onAuthenticated,
        })
      } else {
        const { data, error: signUpError } = await supabaseClient.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: fullName.trim() || email.split('@')[0],
            },
          },
        })
        if (signUpError) throw signUpError
        if (data?.session) {
          await supabaseClient.auth.signOut().catch(() => {})
        }
        setInfo('Account registered as pending activation. Once your account is activated, sign in with your email and password.')
        setMode('login')
      }
    } catch (err) {
      setError(err.message || 'Authentication failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="brand auth-brand">
          <div className="brand-mark"><span /></div>
          <span className="brand-name">northstar<span className="brand-dot">.</span></span>
        </div>
        <span className="eyebrow">COMPANY INBOX & CRM PORTAL</span>
        <h1>{mode === 'login' ? 'Sign in to workspace' : 'Create team account'}</h1>
        <p className="auth-subtitle">
          {mode === 'login'
            ? 'Authorized company personnel only. Access Canadian client profiles, projects, and historical records.'
            : 'New accounts are created pending activation before workspace access is granted.'}
        </p>

        {(error || initialError) && <div className="auth-alert auth-error">{error || initialError}</div>}
        {info && <div className="auth-alert auth-info">{info}</div>}

        <form onSubmit={handleSubmit} className="auth-form">
          {mode === 'signup' && (
            <label>
              <span>Full name</span>
              <div className="auth-input-wrap">
                <User size={15} />
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Avery Wilson"
                />
              </div>
            </label>
          )}
          <label>
            <span>Company email</span>
            <div className="auth-input-wrap">
              <Mail size={15} />
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
              />
            </div>
          </label>
          <label>
            <span>Password</span>
            <div className="auth-input-wrap">
              <Lock size={15} />
              <input
                required
                type="password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
              />
            </div>
          </label>

          <button type="submit" className="button button-primary auth-submit" disabled={loading}>
            {loading ? 'Authenticating...' : mode === 'login' ? (
              <>Sign in <ArrowRight size={15} /></>
            ) : (
              <>Create account <UserPlus size={15} /></>
            )}
          </button>
        </form>

        <div className="auth-switch">
          {mode === 'login' ? (
            <button type="button" className="text-button" onClick={() => { setMode('signup'); setError(''); setInfo('') }}>
              Need an account? Register team access
            </button>
          ) : (
            <button type="button" className="text-button" onClick={() => { setMode('login'); setError(''); setInfo('') }}>
              Already have an account? Sign in
            </button>
          )}
        </div>

        <div className="auth-security-foot">
          <ShieldCheck size={14} />
          <span>Protected by Supabase Auth, JWT verification, and PostgreSQL Row Level Security.</span>
        </div>
      </div>
    </div>
  )
}
