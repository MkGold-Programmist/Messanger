import { tr } from '../../lib/i18n.js'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../lib/api'
import { FOLDER_EMOJI, FOLDER_TYPES, MUTE_OPTIONS } from '../../lib/folders'
import { Avatar, Button, inputClass, Modal } from '../ui/kit'
import Icon from '../ui/Icon'

// ---------- Редактор папки ----------
export const FolderEditor = ({ open, folder, chats, onClose, onSaved, toast }) => {
  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState('📁')
  const [include, setInclude] = useState([])
  const [ids, setIds] = useState([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(folder?.title || '')
    setEmoji(folder?.emoji || '📁')
    setInclude(folder?.include || [])
    setIds(folder?.chat_ids || [])
    setQ('')
    // Сбрасываем форму только при открытии: синхронизация списка чатов не должна стирать ввод.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const list = useMemo(() => {
    const term = q.trim().toLowerCase()
    return chats.filter((c) => !c.is_archived && (!term || (c.title || '').toLowerCase().includes(term)))
  }, [chats, q])

  const toggle = (arr, set, v) => set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])

  const save = async () => {
    setBusy(true)
    try {
      const body = { title: title.trim(), emoji, include, chat_ids: ids }
      const res = folder?.id ? await api.putJson(`/api/folders/${folder.id}`, body) : await api.post('/api/folders', body)
      onSaved(res)
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={folder?.id ? tr("Папка") : tr("Новая папка")}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button loading={busy} disabled={!title.trim() || (!ids.length && !include.length)} onClick={save}>{tr("Сохранить")}</Button>
        </>
      }
    >
      <label className="block text-[13px] font-semibold text-muted mb-1.5" htmlFor="folder-title">{tr("Название")}</label>
      <div className="flex gap-2 mb-2">
        <span className="w-11 h-11 rounded-xl bg-hover grid place-items-center text-2xl shrink-0" aria-hidden="true">{emoji}</span>
        <input id="folder-title" className={inputClass} value={title} maxLength={32} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Например: Проекты")} autoFocus />
      </div>
      <div className="flex flex-wrap gap-1 mb-4" role="radiogroup" aria-label={tr("Значок папки")}>
        {FOLDER_EMOJI.map((e) => (
          <button key={e} type="button" role="radio" aria-checked={emoji === e} onClick={() => setEmoji(e)} className={`w-9 h-9 rounded-lg text-xl cursor-pointer ${emoji === e ? 'bg-accent-soft ring-2 ring-accent' : 'hover:bg-hover'}`}>
            {e}
          </button>
        ))}
      </div>
      <p className="text-[13px] font-semibold text-muted mb-1.5">{tr("Добавлять автоматически")}</p>
      <div className="grid grid-cols-2 gap-1.5 mb-4">
        {FOLDER_TYPES.map(([id, label]) => (
          <label key={id} className={`flex items-center gap-2 h-10 px-3 rounded-xl border cursor-pointer text-[14px] font-semibold ${include.includes(id) ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line hover:bg-hover'}`}>
            <input type="checkbox" className="accent-[var(--accent)]" checked={include.includes(id)} onChange={() => toggle(include, setInclude, id)} />
            {label}
          </label>
        ))}
      </div>
      <p className="text-[13px] font-semibold text-muted mb-1.5">{tr("Чаты")} {ids.length > 0 && <span className="text-accent-ink">{tr("· выбрано")} {ids.length}</span>}</p>
      <input className={`${inputClass} mb-2`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Найти чат")} aria-label={tr("Найти чат")} />
      <div className="max-h-64 overflow-y-auto -mx-1">
        {list.map((c) => (
          <label key={c.id} className="flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-hover cursor-pointer">
            <input type="checkbox" className="w-4 h-4 accent-[var(--accent)]" checked={ids.includes(c.id)} onChange={() => toggle(ids, setIds, c.id)} />
            <Avatar src={c.avatar} name={c.title} id={c.peer?.id || c.id} size={34} saved={c.is_saved} group={c.type === 'group' || c.type === 'channel'} />
            <span className="flex-1 min-w-0 truncate text-[14px] font-semibold">{c.title}</span>
          </label>
        ))}
      </div>
    </Modal>
  )
}

// ---------- Всплывающее меню (чат или папка) ----------
export const PopMenu = ({ at, items, onClose }) => {
  const ref = useRef(null)
  const [pos, setPos] = useState({ left: at.x, top: at.y, ready: false })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)), ready: true })
  }, [at])
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <>
      <div className="fixed inset-0 z-[70]" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose() }} />
      <div
        ref={ref}
        role="menu"
        className="fixed z-[71] w-60 max-h-[70dvh] overflow-y-auto py-1.5 rounded-2xl glass-strong border border-glass animate-pop"
        style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
      >
        {items.map((it, i) =>
          it.divider ? (
            <div key={i} className="my-1 border-t border-line" />
          ) : it.heading ? (
            <p key={i} className="px-4 pt-1.5 pb-0.5 text-[13px] font-bold text-muted">{it.heading}</p>
          ) : (
            <button
              key={i}
              type="button"
              role="menuitem"
              onClick={() => {
                onClose()
                it.run()
              }}
              className={`w-full flex items-center gap-3 px-4 py-2 text-left text-[14px] font-semibold hover:bg-hover cursor-pointer ${it.danger ? 'text-danger' : ''}`}
            >
              {it.icon && <Icon name={it.icon} className={`w-[18px] h-[18px] shrink-0 ${it.danger ? '' : 'text-muted'}`} />}
              {it.emoji && <span className="w-[18px] text-center shrink-0">{it.emoji}</span>}
              <span className="flex-1 min-w-0 truncate">{it.label}</span>
              {it.checked && <Icon name="check" className="w-4 h-4 text-accent-ink shrink-0" />}
            </button>
          ),
        )}
      </div>
    </>,
    document.body,
  )
}

export const MuteChooser = ({ onPick }) => (
  <div className="grid grid-cols-2 gap-1.5 px-4 pb-3" role="group" aria-label={tr("Выключить уведомления")}>
    {MUTE_OPTIONS.map(([sec, label]) => (
      <button key={sec} type="button" onClick={() => onPick(sec)} className="h-9 rounded-xl bg-hover hover:bg-accent-soft hover:text-accent-ink text-[13px] font-semibold cursor-pointer">
        {label}
      </button>
    ))}
  </div>
)
