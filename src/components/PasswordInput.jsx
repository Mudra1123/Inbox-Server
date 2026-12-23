import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'

/**
 * Reusable password input with an accessible Show/Hide visibility toggle.
 */
export function PasswordInput({
  value,
  onChange,
  placeholder,
  required = false,
  minLength,
  disabled = false,
  leadingIcon = null,
  wrapperClassName = 'password-input-row',
  ariaLabel = 'Password',
}) {
  const [visible, setVisible] = useState(false)

  return (
    <div className={wrapperClassName}>
      {leadingIcon}
      <input
        required={required}
        type={visible ? 'text' : 'password'}
        minLength={minLength}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
      />
      <button
        type="button"
        className="password-toggle-btn"
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        disabled={disabled}
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  )
}
