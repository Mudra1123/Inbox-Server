import { useState } from 'react'
import { BadgeCheck, CheckCircle2, KeyRound, Mail, ShieldCheck, UserCheck } from 'lucide-react'
import { api } from '../lib/api'
import { PasswordInput } from './PasswordInput'
import { validateSetupPassword } from './AuthGate'
import { buildComposerDigitalSignature } from './mail/mailUtils'

export function ProfileSettingsView({
  currentUser,
  mailOverview = null,
  onProfileUpdated,
  notify,
  embedded = false,
}) {
  const isAdmin = currentUser?.role === 'admin'
  const [fullName, setFullName] = useState(currentUser?.full_name || '')
  const [designation, setDesignation] = useState(currentUser?.job_title || '')
  const [personalEmail, setPersonalEmail] = useState(currentUser?.personal_email || '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileError, setProfileError] = useState('')

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPwd, setSavingPwd] = useState(false)
  const [pwdError, setPwdError] = useState('')
  const [pwdSuccess, setPwdSuccess] = useState('')

  const mailbox = mailOverview?.mailbox || null
  const signaturePreview = buildComposerDigitalSignature({
    user: {
      ...currentUser,
      full_name: fullName.trim() || currentUser?.full_name,
      job_title: (isAdmin ? designation.trim() : currentUser?.job_title) || currentUser?.job_title,
    },
    mailbox,
    signature: mailOverview?.signature || null,
  })

  const handleSaveProfile = async (e) => {
    e.preventDefault()
    setProfileError('')
    setSavingProfile(true)
    try {
      const payload = { full_name: fullName.trim() }
      if (personalEmail.trim()) payload.personal_email = personalEmail.trim().toLowerCase()
      const res = await api.updateOwnProfile(payload)
      let mergedProfile = res?.profile || {}

      if (isAdmin && currentUser?.id && designation.trim() !== String(currentUser?.job_title || '').trim()) {
        const userRes = await api.updateUser(currentUser.id, {
          job_title: designation.trim(),
        })
        if (userRes?.user) {
          mergedProfile = { ...mergedProfile, job_title: userRes.user.job_title }
        } else {
          mergedProfile = { ...mergedProfile, job_title: designation.trim() }
        }
      }

      if (notify) notify('Profile updated')
      if (onProfileUpdated) await onProfileUpdated(mergedProfile)
    } catch (err) {
      const msg = err?.message || 'Unable to update profile.'
      setProfileError(msg)
      if (notify) notify(msg)
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async (e) => {
    e.preventDefault()
    setPwdError('')
    setPwdSuccess('')
    const validationErr = validateSetupPassword(newPassword, confirmPassword)
    if (validationErr) {
      setPwdError(validationErr)
      return
    }
    setSavingPwd(true)
    try {
      await api.changeOwnPassword({
        current_password: currentPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
      })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPwdSuccess('Your TEJASKP AI SOFTWARE password has been updated.')
      if (notify) notify('Password updated')
    } catch (err) {
      const msg = err?.message || 'Unable to change password.'
      setPwdError(msg)
      if (notify) notify(msg)
    } finally {
      setSavingPwd(false)
    }
  }

  const cards = (
    <>
      <section className={embedded ? '' : 'panel settings-content'} style={embedded ? { marginBottom: 20 } : undefined}>
        <h2>Account identity</h2>
        <p>Role and Portal ID are managed by your TEJASKP AI SOFTWARE administrator.</p>
        <div className="emp-card-details-grid" style={{ marginBottom: 16 }}>
          <div className="emp-detail-item">
            <span>Role</span>
            <strong style={{ textTransform: 'capitalize' }}>
              <UserCheck size={13} style={{ display: 'inline', marginRight: 5 }} />
              {currentUser?.role || 'employee'}
            </strong>
          </div>
          <div className="emp-detail-item">
            <span>Portal ID</span>
            <strong>{currentUser?.portal_id || 'Pending Migration 014 assignment'}</strong>
          </div>
          <div className="emp-detail-item">
            <span>Designation</span>
            <strong>{signaturePreview.designation}</strong>
          </div>
          <div className="emp-detail-item">
            <span>Workspace Login Email</span>
            <strong>{currentUser?.email || '—'}</strong>
          </div>
          <div className="emp-detail-item">
            <span>Company Mailbox</span>
            <strong>
              <Mail size={13} style={{ display: 'inline', marginRight: 5 }} />
              {mailbox?.email_address ? `${mailbox.email_address} (${mailbox.status})` : 'Not provisioned yet'}
            </strong>
          </div>
        </div>

        {profileError && (
          <div className="auth-alert auth-error" role="alert" style={{ marginBottom: 12 }}>
            {profileError}
          </div>
        )}

        <form onSubmit={handleSaveProfile} className="form-grid" style={{ maxWidth: 520 }}>
          <label>
            Full name
            <input
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </label>
          {isAdmin && (
            <label>
              Designation
              <input
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="e.g. Director, Operations Head"
              />
            </label>
          )}
          <label>
            Personal / recovery email
            <input
              type="email"
              value={personalEmail}
              onChange={(e) => setPersonalEmail(e.target.value)}
              placeholder="personal@example.com"
            />
          </label>
          <div className="form-full">
            <button type="submit" className="button button-primary btn-xs" disabled={savingProfile}>
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>

        <div className="cmail-signature-preview profile-signature-box" aria-label="Email digital signature preview">
          <div className="cmail-signature-preview-head">
            <span>
              <BadgeCheck size={13} /> Email Digital Signature
            </span>
            <small>Attached at the end of emails sent from {signaturePreview.email || 'your @tejaskpai.com mailbox'}</small>
          </div>
          <div className="cmail-signature-preview-body">
            <strong>{signaturePreview.name}</strong>
            <span>{signaturePreview.designation} &middot; {signaturePreview.company}</span>
            {signaturePreview.email && <small>{signaturePreview.email}</small>}
          </div>
        </div>
      </section>

      {embedded && <div className="settings-divider" />}

      <section className={embedded ? '' : 'panel settings-content'}>
        <h2><KeyRound size={16} style={{ display: 'inline', marginRight: 6 }} />Change password</h2>
        <p>Use at least 10 characters with uppercase, lowercase, and numeric characters.</p>

        {pwdError && <div className="auth-alert auth-error" role="alert" style={{ marginBottom: 12 }}>{pwdError}</div>}
        {pwdSuccess && (
          <div className="auth-alert auth-info" role="status" style={{ marginBottom: 12 }}>
            <CheckCircle2 size={14} style={{ display: 'inline', marginRight: 6 }} />
            {pwdSuccess}
          </div>
        )}

        <form onSubmit={handleChangePassword} className="auth-form" style={{ maxWidth: 420 }}>
          <label>
            <span>Current password</span>
            <PasswordInput
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter current password"
              ariaLabel="Current password"
            />
          </label>
          <label>
            <span>New password</span>
            <PasswordInput
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 10 characters"
              ariaLabel="New password"
            />
          </label>
          <label>
            <span>Confirm new password</span>
            <PasswordInput
              required
              minLength={10}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              ariaLabel="Confirm new password"
            />
          </label>
          <div>
            <button type="submit" className="button button-primary btn-xs" disabled={savingPwd}>
              {savingPwd ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>

        <div className="demo-note inline-note" style={{ marginTop: 14 }}>
          <ShieldCheck size={14} /> Passwords are verified and stored securely through Supabase Auth. Plaintext passwords are never stored.
        </div>
      </section>
    </>
  )

  if (embedded) return cards

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">MY ACCOUNT &amp; SECURITY</div>
          <h1>My Profile</h1>
          <p>Manage your TEJASKP AI SOFTWARE profile details, personal contact email, and account password.</p>
        </div>
      </div>

      <div className="settings-layout">
        {cards}
      </div>
    </>
  )
}
