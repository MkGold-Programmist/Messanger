import { tr } from '../../lib/i18n.js'
import TabArt from '../ui/TabArt'
/* Общие элементы рабочих разделов. */
import { useEffect, useState } from 'react'
import { Avatar, Button, IconButton, Modal, SectionIcon } from '../ui/kit'
import Icon from '../ui/Icon'
import HScroll from '../ui/HScroll'
import UserPicker from '../chat/UserPicker'

// nav — вкладки раздела над заголовком (например, «Сегодня · Задачи · Сделки» в «Работе»).
export const PageHeader = ({ title, subtitle, icon, actions, children, nav }) => (
  <div className="section-head shrink-0 bg-panel border-b border-line safe-top">
    {nav && <div className="px-4 sm:px-6 pt-3 sm:pt-4 -mb-1">{nav}</div>}
    <div className={`px-4 sm:px-6 ${nav ? 'pt-2.5' : 'pt-4 sm:pt-5'} pb-3 flex items-center gap-3 flex-wrap`}>
      <div className="min-w-0 flex-1 basis-48 flex items-center gap-3">
        {icon && <SectionIcon name={icon} className="w-10 h-10 sm:w-12 sm:h-12" />}
        <div className="min-w-0">
          <h1 className="font-display font-bold text-[22px] sm:text-[26px] leading-tight">{title}</h1>
          {subtitle && <p className="text-[13.5px] text-muted truncate mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
    {children && <div className="px-4 sm:px-6 pb-3">{children}</div>}
  </div>
)

// Переключатель вкладок-«таблеток» с необязательными счётчиками.
export const Segmented = ({ items, value, onChange, className = '' }) => (
  <HScroll className={className} innerClassName="gap-1 py-1 -my-1" role="tablist" activeKey={value} pill>
    {items.map((it) => {
      const on = it.id === value
      return (
        <button
          key={it.id}
          type="button"
          role="tab"
          aria-selected={on}
          onClick={() => onChange(it.id)}
          className={`shrink-0 h-8.5 px-3 rounded-full text-[13px] font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors duration-300 cursor-pointer ${
            on ? 'text-select-fg' : 'text-muted hover:text-fg hover:bg-hover'
          }`}
        >
          {it.icon && <TabArt name={it.icon} />}
          {it.label}
          {it.count > 0 && (
            <span className={`min-w-4.5 h-4.5 px-1 rounded-full text-[10.5px] grid place-items-center ${it.alert ? 'bg-accent text-accent-fg' : on ? 'bg-white/20' : 'bg-line'}`}>
              {it.count}
            </span>
          )}
        </button>
      )
    })}
  </HScroll>
)

export const AvatarStack = ({ users = [], size = 24, max = 4 }) => (
  <span className="flex -space-x-1.5">
    {users.slice(0, max).map((u) => (
      <span key={u.id} className="rounded-full ring-2 ring-panel" title={u.display_name}>
        <Avatar src={u.avatar} name={u.display_name} id={u.id} size={size} />
      </span>
    ))}
    {users.length > max && (
      <span className="rounded-full ring-2 ring-panel bg-raised text-[10px] font-bold text-muted grid place-items-center" style={{ width: size, height: size }}>
        +{users.length - max}
      </span>
    )}
  </span>
)

export const PersonChip = ({ user, onRemove, sub }) => (
  <span className="inline-flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-full bg-raised border border-line text-[13px] max-w-full">
    <Avatar src={user.avatar} name={user.display_name} id={user.id} size={24} />
    <span className="truncate font-medium">{user.display_name}</span>
    {sub && <span className="text-muted text-xs">{sub}</span>}
    {onRemove && (
      <button type="button" onClick={onRemove} className="text-faint hover:text-danger cursor-pointer" aria-label={tr("Убрать {value0}", { value0: user.display_name })}>
        <Icon name="x" className="w-3.5 h-3.5" />
      </button>
    )}
  </span>
)

// Поле выбора людей: чипы + кнопка «Добавить», выбор — в отдельном окне.
export const PeopleField = ({ label, value, onChange, single = false, exclude = [], addLabel = 'Добавить' }) => {
  const [open, setOpen] = useState(false)
  const list = single ? (value ? [value] : []) : value
  return (
    <div>
      {label && <span className="block text-[13px] font-semibold text-muted mb-1.5">{label}</span>}
      <div className="flex flex-wrap gap-1.5 items-center">
        {list.map((u) => (
          <PersonChip key={u.id} user={u} onRemove={single ? null : () => onChange(list.filter((x) => x.id !== u.id))} />
        ))}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="h-8 px-3 rounded-full border border-dashed border-line text-[13px] font-semibold text-accent-ink hover:bg-accent-soft cursor-pointer"
        >
          {single && list.length ? tr("Сменить") : `+ ${addLabel}`}
        </button>
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={label || tr("Сотрудники")}
        footer={!single && <Button onClick={() => setOpen(false)}>{tr("Готово")}</Button>}
      >
        <UserPicker
          single={single}
          exclude={exclude}
          selected={list.map((u) => u.id)}
          onToggle={(u) => {
            if (single) {
              onChange(u)
              setOpen(false)
            } else onChange(list.some((x) => x.id === u.id) ? list.filter((x) => x.id !== u.id) : [...list, u])
          }}
        />
      </Modal>
    </div>
  )
}

// Карточка сущности: справа на десктопе, во весь экран на телефоне.
export const Drawer = ({ open, onClose, children, label, width = 'md:w-[560px]' }) => {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-modal="true"]') && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[70] flex justify-end" aria-label={label}>
      <div className="absolute inset-0 bg-black/35 animate-fade" onClick={onClose} />
      <aside className={`relative w-full ${width} h-full bg-panel shadow-[var(--shadow)] flex flex-col animate-slide-left safe-top`}>
        {children}
      </aside>
    </div>
  )
}

export const DrawerHead = ({ onClose, children, actions }) => (
  <div className="shrink-0 flex items-center gap-2 px-3 py-2.5 border-b border-line">
    <IconButton icon="back" label={tr("Закрыть")} onClick={onClose} className="md:hidden" />
    <div className="flex-1 min-w-0">{children}</div>
    {actions}
    <IconButton icon="x" label={tr("Закрыть")} onClick={onClose} className="hidden md:grid" />
  </div>
)

export const Pill = ({ color, children, solid = false, className = '' }) => (
  <span
    className={`inline-flex items-center gap-1.5 h-6 px-2 rounded-full text-[11.5px] font-bold whitespace-nowrap ${className}`}
    style={solid ? { background: color, color: '#fff' } : { background: `${color}1f`, color }}
  >
    {!solid && <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />}
    {children}
  </span>
)

export const Stat = ({ label, value, hint, tone }) => (
  <div className="rounded-2xl bg-panel border border-line p-3 sm:p-4 min-w-0">
    <p className="text-[12px] font-semibold text-muted leading-tight line-clamp-2">{label}</p>
    <p className={`font-display font-bold text-[18px] sm:text-[22px] leading-tight mt-1 break-words ${tone === 'ok' ? 'text-ok' : tone === 'bad' ? 'text-danger' : ''}`}>{value}</p>
    {hint && <p className="text-[12px] text-faint mt-0.5 truncate">{hint}</p>}
  </div>
)
