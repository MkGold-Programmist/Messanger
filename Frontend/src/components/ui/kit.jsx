import TabArt from './TabArt'
/* Базовые элементы интерфейса CompWork. */
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { avatarColor, initials } from '../../lib/format'
import { absoluteUrl } from '../../lib/api'
import Icon from './Icon'

export const Avatar = ({ src, name, id, size = 44, online = false, saved = false, group = false, className = '' }) => {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) }
  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: size, height: size }}>
      {saved ? (
        <div className="rounded-full select-grad text-accent-fg grid place-items-center avatar-gem-ring" style={style}>
          <Icon name="bookmark" className="w-[45%] h-[45%]" />
        </div>
      ) : src ? (
        <img src={absoluteUrl(src)} alt="" className="rounded-full object-cover" style={style} draggable={false} loading="lazy" decoding="async" />
      ) : (
        <div className="avatar-gem rounded-full text-white font-bold grid place-items-center select-none" style={{ ...style, '--av': avatarColor(id || name) }}>
          {group && !name ? <Icon name="users" className="w-1/2 h-1/2" /> : initials(name)}
        </div>
      )}
      {online && (
        <span
          className="absolute rounded-full bg-[#2fbf71] border-panel"
          style={{ width: size * 0.28, height: size * 0.28, right: 0, bottom: 0, borderWidth: Math.max(2, size * 0.05), borderStyle: 'solid', borderColor: 'var(--panel)' }}
        />
      )}
    </div>
  )
}

export const Button = ({ variant = 'primary', className = '', children, loading, ...props }) => {
  const styles = {
    primary: 'select-grad bg-accent text-accent-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_1px_2px_rgba(120,10,18,0.25)] hover:brightness-110 active:brightness-95',
    ghost: 'text-fg hover:bg-hover',
    soft: 'bg-raised text-fg hover:bg-hover border border-line',
    danger: 'text-danger hover:bg-danger/10',
    dangerSolid: 'bg-danger text-white hover:brightness-110',
  }
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-sm font-semibold transition active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${styles[variant]} ${className}`}
    >
      {loading && <span className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin" />}
      {children}
    </button>
  )
}

export const IconButton = ({ icon, label, className = '', active = false, size = 'w-5 h-5', ...props }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    {...props}
    className={`grid place-items-center w-10 h-10 rounded-full transition cursor-pointer shrink-0 disabled:opacity-40 ${active ? 'text-accent-ink bg-accent-soft' : 'text-muted hover:text-fg hover:bg-hover'} ${className}`}
  >
    <Icon name={icon} className={size} />
  </button>
)

export const Field = ({ label, hint, error, children }) => (
  <label className="block">
    {label && <span className="block text-[13px] font-semibold text-muted mb-1.5">{label}</span>}
    {children}
    {error ? <span className="block text-xs text-danger mt-1.5">{error}</span> : hint ? <span className="block text-xs text-faint mt-1.5">{hint}</span> : null}
  </label>
)

export const inputClass =
  'w-full h-11 px-3.5 rounded-xl bg-raised border border-line text-[15px] text-fg placeholder:text-faint outline-none focus:border-accent focus:ring-3 focus:ring-accent/15 transition'

export const Toggle = ({ checked, onChange, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative w-11 h-6.5 rounded-full transition shrink-0 cursor-pointer disabled:opacity-50 ${checked ? 'bg-accent' : 'bg-line'}`}
  >
    <span className={`absolute top-0.75 left-0.75 w-5 h-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4.5' : ''}`} />
  </button>
)

// Модальное окно: на телефоне — нижний «лист», на десктопе — диалог по центру.
export const Modal = ({ open, onClose, title, children, footer, wide = false }) => {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  // Портал в <body>: окно всегда поверх всего, какой бы стековый контекст ни был у родителя.
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[3px] animate-fade" onClick={onClose} />
      <div
        className={`relative w-full ${wide ? 'sm:max-w-xl' : 'sm:max-w-md'} max-h-[88dvh] flex flex-col glass-strong sm:rounded-3xl rounded-t-3xl border border-glass animate-sheet sm:animate-pop safe-bottom`}
      >
        <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-2">
          <h2 className="text-[17px] font-bold">{title}</h2>
          <IconButton icon="x" label="Закрыть" onClick={onClose} className="-mr-2" />
        </div>
        <div className="px-5 pb-4 overflow-y-auto">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-line flex justify-end gap-2">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export const Spinner = ({ className = 'w-6 h-6' }) => <span className={`inline-block rounded-full border-2 border-accent border-t-transparent animate-spin ${className}`} />

export const SectionIcon = ({ name, className = '' }) => (
  <span className={`section-icon ${className}`} data-icon={name}>
    <TabArt name={name} className="w-[56%] h-[56%]" />
  </span>
)

export const Empty = ({ icon, title, text, action }) => (
  <div className="flex flex-col items-center justify-center text-center px-8 py-12 gap-2">
    {icon && (
      <SectionIcon name={icon} className="w-14 h-14 mb-2" />
    )}
    <p className="font-display font-bold text-[17px]">{title}</p>
    {text && <p className="text-sm text-muted max-w-xs leading-relaxed">{text}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>
)

// key по числу: при изменении счётчик коротко «подпрыгивает» (только transform — дёшево).
export const Badge = ({ children, muted = false, className = '' }) => (
  <span key={children} className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold grid place-items-center tabular-nums animate-badge ${muted ? 'bg-faint/60 text-panel' : 'bg-accent text-accent-fg'} ${className}`}>
    {children > 999 ? '999+' : children}
  </span>
)

export const RoleTag = ({ role }) => {
  if (role === 'owner') return <span className="text-[11px] font-semibold text-seal">владелец</span>
  if (role === 'admin') return <span className="text-[11px] font-semibold text-accent-ink">админ</span>
  return null
}

// Знак CompWork: щит (защита) с облачком сообщения внутри.
const MARK_PATH = 'M12 2.3 19.8 5.2V11c0 4.7-3.2 8.6-7.8 10.5C7.4 19.6 4.2 15.7 4.2 11V5.2Z M9.6 7.4H14.4A2 2 0 0 1 16.4 9.4V11.6A2 2 0 0 1 14.4 13.6H11.4L8.9 15.6V13.45A2 2 0 0 1 7.6 11.6V9.4A2 2 0 0 1 9.6 7.4Z M9.1 10.5a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0Z M11.2 10.5a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0Z M13.3 10.5a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0Z'

// tone: 'brand' — красная плитка; 'inverted' — белая; 'rail' — по теме навигации (белая на красном, красная на чёрном).
export const Logo = ({ size = 40, inverted = false, tone, className = '' }) => (
  <span
    className={`grid place-items-center shrink-0 ${tone === 'rail' ? 'bg-rail-logo-bg text-rail-logo-fg' : inverted ? 'bg-white text-accent-ink' : 'bg-accent text-white'} ${className}`}
    style={{ width: size, height: size, borderRadius: size * 0.3 }}
  >
    <svg viewBox="0 0 24 24" width={size * 0.62} height={size * 0.62} aria-hidden="true">
      <path d={MARK_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  </span>
)
