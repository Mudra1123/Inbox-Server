import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, KeyRound, Lock, ShieldCheck, User } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { api } from '../lib/api'
import { PasswordInput } from './PasswordInput'
import brandLogo from '../assets/tejaskp-logo.jpg'

export function validateSetupPassword(password, confirmPassword) {
  const pwd = String(password || '')
  if (pwd.length < 10) {
    return 'Password must be at least 10 characters.'
  }
  if (!/[a-z]/.test(pwd) || !/[A-Z]/.test(pwd) || !/[0-9]/.test(pwd)) {
    return 'Password must include uppercase, lowercase, and numeric characters.'
  }
  if (pwd !== String(confirmPassword || '')) {
    return 'Password confirmation does not match.'
  }
  return ''
}

export async function authenticateWorkspaceUser({
  identifier,
  email,
  password,
  supabaseClient,
  fetchUserProfile,
  loginRequest,
  onBeforeLogin,
  onLoginRejected,
  onAuthenticated,
}) {
  if (onBeforeLogin) onBeforeLogin()

  const cleanIdentifier = String(identifier ?? email ?? '').trim().toLowerCase()
  if (!cleanIdentifier) {
    if (onLoginRejected) onLoginRejected()
    throw new Error('Portal ID or email is required.')
  }

  let session = null
  let actualUser = null

  // Use server-side /api/auth/login whenever available (supports Portal ID + email, rate limiting, & zero email enumeration).
  // Fall back directly to supabaseClient.auth.signInWithPassword only for legacy email-only test mocks without backend login.
  const canUseBackendLogin = Boolean(loginRequest || (!fetchUserProfile && typeof supabaseClient?.auth?.setSession === 'function'))

  if (canUseBackendLogin) {
    try {
      const loginPayload = loginRequest
        ? await loginRequest({ identifier: cleanIdentifier, password })
        : await api.loginWithIdentifier({ identifier: cleanIdentifier, password })

      session = loginPayload?.session || null
      actualUser = loginPayload?.user || null

      if (session?.access_token && session?.refresh_token && typeof supabaseClient?.auth?.setSession === 'function') {
        await supabaseClient.auth.setSession({
          access_token: session.access_token,
          refresh_token: session.refresh_token,
        })
      }
    } catch (loginErr) {
      if (onLoginRejected) onLoginRejected()
      throw loginErr
    }
  } else {
    if (!cleanIdentifier.includes('@')) {
      if (onLoginRejected) onLoginRejected()
      throw new Error('Portal ID login requires backend authentication service.')
    }
    const { data, error: signInError } = await supabaseClient.auth.signInWithPassword({
      email: cleanIdentifier,
      password,
    })
    if (signInError) {
      if (onLoginRejected) onLoginRejected()
      throw signInError
    }
    session = data?.session || null
  }

  const accessToken = session?.access_token
  if (!accessToken) {
    if (onLoginRejected) onLoginRejected()
    throw new Error('Authentication session could not be established.')
  }

  if (!actualUser) {
    try {
      if (fetchUserProfile) {
        const mePayload = await fetchUserProfile(accessToken)
        actualUser = mePayload?.user || null
      } else {
        const mePayload = await api.me()
        actualUser = mePayload?.user || null
      }
    } catch (profileErr) {
      await supabaseClient?.auth?.signOut?.().catch(() => {})
      if (onLoginRejected) onLoginRejected()
      throw profileErr
    }
  }

  if (!actualUser || !actualUser.is_active) {
    await supabaseClient?.auth?.signOut?.().catch(() => {})
    if (onLoginRejected) onLoginRejected()
    throw new Error('Your account is pending activation or has been deactivated.')
  }

  if (onAuthenticated) {
    await onAuthenticated(session, actualUser)
  }
  return { session, user: actualUser }
}

export function FirstLoginPasswordSetup({
  setupToken = '',
  currentUser = null,
  onCompleted,
  onCancelToLogin,
  completeSetupFn,
  changePasswordFn,
}) {
  const isTokenMode = Boolean(setupToken)
  const [currentPassword, setCurrentPassword] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [doneMessage, setDoneMessage] = useState('')

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    const validationErr = validateSetupPassword(password, confirmPassword)
    if (validationErr) {
      setError(validationErr)
      return
    }
    setBusy(true)
    try {
      if (isTokenMode) {
        const res = completeSetupFn
          ? await completeSetupFn({ token: setupToken, password, confirm_password: confirmPassword })
          : await api.completePasswordSetup({ token: setupToken, password, confirm_password: confirmPassword })
        setDoneMessage('Password setup completed. You can now sign in to TEJASKP AI SOFTWARE with your Portal ID and new password.')
        if (onCompleted) await onCompleted(res)
      } else {
        const res = changePasswordFn
          ? await changePasswordFn({
              current_password: currentPassword || undefined,
              new_password: password,
              confirm_password: confirmPassword,
            })
          : await api.changeOwnPassword({
              current_password: currentPassword || undefined,
              new_password: password,
              confirm_password: confirmPassword,
            })
        setDoneMessage('Your workspace password is updated.')
        if (onCompleted) await onCompleted(res)
      }
    } catch (err) {
      setError(err?.message || 'Unable to complete password setup. The link may be expired or already used.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="brand auth-brand">
          <div className="workspace-icon workspace-icon-brand">
            <img src={brandLogo} alt="TEJASKP AI SOFTWARE logo" className="brand-logo-img" />
          </div>
          <span className="brand-name">TEJASKP AI SOFTWARE</span>
        </div>
        <span className="eyebrow">FIRST-LOGIN PASSWORD SETUP</span>
        <h1>Set your workspace password</h1>
        <p className="auth-subtitle">
          {currentUser?.full_name
            ? `Welcome, ${currentUser.full_name}. Set a private password to activate access to TEJASKP AI SOFTWARE.`
            : 'Use your single-use setup link to create a private TEJASKP AI SOFTWARE workspace password.'}
        </p>

        {error && <div className="auth-alert auth-error" role="alert">{error}</div>}
        {doneMessage && (
          <div className="auth-alert auth-info" role="status">
            <CheckCircle2 size={14} style={{ display: 'inline', marginRight: 6 }} />
            {doneMessage}
          </div>
        )}

        {!doneMessage && (
          <form onSubmit={handleSubmit} className="auth-form">
            {!isTokenMode && !currentUser?.must_change_password && (
              <label>
                <span>Current password</span>
                <PasswordInput
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  leadingIcon={<KeyRound size={15} />}
                  wrapperClassName="auth-input-wrap"
                  ariaLabel="Current password"
                />
              </label>
            )}
            <label>
              <span>New password</span>
              <PasswordInput
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 10 characters"
                leadingIcon={<Lock size={15} />}
                wrapperClassName="auth-input-wrap"
                ariaLabel="New password"
              />
            </label>
            <label>
              <span>Confirm password</span>
              <PasswordInput
                required
                minLength={10}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                leadingIcon={<Lock size={15} />}
                wrapperClassName="auth-input-wrap"
                ariaLabel="Confirm password"
              />
            </label>
            <div className="demo-note inline-note">
              <ShieldCheck size={14} /> Use at least 10 characters including uppercase, lowercase, and a number. Setup links expire after single use.
            </div>
            <button type="submit" className="button button-primary auth-submit" disabled={busy}>
              {busy ? 'Saving password...' : <>Complete setup <ArrowRight size={15} /></>}
            </button>
          </form>
        )}

        {onCancelToLogin && (
          <div className="auth-switch">
            <button type="button" className="text-button" onClick={onCancelToLogin}>
              Back to TEJASKP AI SOFTWARE sign in
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export function AuthGate({
  onAuthenticated,
  onBeforeLogin,
  onLoginRejected,
  initialError = '',
  initialSetupToken = '',
  supabaseClient = supabase,
  fetchUserProfile,
  loginRequest,
}) {
  const [setupToken, setSetupToken] = useState(initialSetupToken)
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (typeof window === 'undefined' || initialSetupToken) return
    const params = new URLSearchParams(window.location.search)
    const token = params.get('setup_token')
    if (token) {
      setSetupToken(token)
      params.delete('setup_token')
      const remaining = params.toString()
      const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash || ''}`
      window.history.replaceState({}, document.title, cleanUrl)
    }
  }, [initialSetupToken])

  if (setupToken) {
    return (
      <FirstLoginPasswordSetup
        setupToken={setupToken}
        onCancelToLogin={() => {
          setSetupToken('')
          setError('')
        }}
      />
    )
  }

  if (!supabaseClient) {
    return (
      <div className="auth-shell">
        <div className="auth-card auth-setup-card">
          <div className="brand auth-brand">
            <div className="workspace-icon workspace-icon-brand">
            <img src={brandLogo} alt="TEJASKP AI SOFTWARE logo" className="brand-logo-img" />
          </div>
            <span className="brand-name">TEJASKP AI SOFTWARE</span>
          </div>
          <span className="eyebrow">WORKSPACE SETUP REQUIRED</span>
          <h1>Workspace connection unavailable</h1>
          <p className="auth-subtitle">
            Workspace authentication and data services are not configured yet.
          </p>
          <div className="setup-steps">
            <div className="setup-step">
              <strong>Contact your administrator</strong>
              <p>Please ask your TEJASKP AI SOFTWARE administrator to complete the portal configuration before signing in.</p>
            </div>
          </div>
          <div className="demo-note inline-note">
            <ShieldCheck size={14} /> Access to TEJASKP AI SOFTWARE records requires verified workspace authentication.
          </div>
        </div>
      </div>
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      await authenticateWorkspaceUser({
        identifier,
        password,
        supabaseClient,
        fetchUserProfile,
        loginRequest,
        onBeforeLogin,
        onLoginRejected,
        onAuthenticated,
      })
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
          <div className="workspace-icon workspace-icon-brand">
            <img src={brandLogo} alt="TEJASKP AI SOFTWARE logo" className="brand-logo-img" />
          </div>
          <span className="brand-name">TEJASKP AI SOFTWARE</span>
        </div>
        <span className="eyebrow">COMPANY INBOX & CRM PORTAL</span>
        <h1>Sign in to workspace</h1>
        <p className="auth-subtitle">
          Authorized TEJASKP AI SOFTWARE personnel only. Sign in with your Portal ID or company email.
        </p>

        {(error || initialError) && <div className="auth-alert auth-error" role="alert">{error || initialError}</div>}

        <form onSubmit={handleSubmit} className="auth-form">
          <label>
            <span>Portal ID or email</span>
            <div className="auth-input-wrap">
              <User size={15} />
              <input
                required
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="portal.id or name@tejaskpai.com"
              />
            </div>
          </label>
          <label>
            <span>Password</span>
            <PasswordInput
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              leadingIcon={<Lock size={15} />}
              wrapperClassName="auth-input-wrap"
              ariaLabel="Password"
            />
          </label>

          <button type="submit" className="button button-primary auth-submit" disabled={loading}>
            {loading ? 'Authenticating...' : <>Sign in <ArrowRight size={15} /></>}
          </button>
        </form>

        <div className="auth-security-foot">
          <ShieldCheck size={14} />
          <span>Accounts are provisioned exclusively by your TEJASKP AI SOFTWARE administrator.</span>
        </div>
      </div>
    </div>
  )
}
