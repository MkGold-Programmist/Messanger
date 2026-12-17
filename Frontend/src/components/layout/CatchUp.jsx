import { tr } from '../../lib/i18n.js'
import { useEffect, useRef, useState } from 'react'
import { useDigestChecked, useDigestOpen } from '../../lib/overlays'
import { useNavigate } from 'react-router-dom'
import { useChats } from '../../context/ChatsContext'
import { plural } from '../../lib/format'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'

const SEEN_KEY = 'bastion.catchupSeen'
const seenGet = () => {
  try {
    return sessionStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}
const seenSet = (v) => {
  try {
    sessionStorage.setItem(SEEN_KEY, v)
  } catch {
    /* приватный режим */
  }
}

const AWAY_MS = 45 * 60 * 1000 // «Пока вас не было» — после 45 минут отсутствия или при открытии

/*
  Сводка «Пока вас не было»: сколько пришло, где упомянули, что ждёт визы —
  и самые важные чаты одним списком. Показывается при открытии приложения
  и при возвращении после долгого отсутствия, если накопилось что-то значимое.
*/
const CatchUp = () => {
  const { chats, pending, loading } = useChats()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const shownFor = useRef(seenGet()) // после перезагрузки вкладки не показываем то же самое снова
  const hiddenAt = useRef(null)
  const armed = useRef(true) // первый показ — при открытии приложения
  const digestOpen = useDigestOpen() // сводка дня открыта — подождём, пока её закроют
  const digestChecked = useDigestChecked()

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now()
      else if (hiddenAt.current && Date.now() - hiddenAt.current > AWAY_MS) armed.current = true
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const important = chats.filter((c) => !c.is_muted && !c.is_archived && c.unread_count > 0)
  const unread = important.reduce((s, c) => s + c.unread_count, 0)
  const mentions = important.reduce((s, c) => s + (c.mentions || 0), 0)
  const signature = `${unread}|${mentions}|${pending.length}`

  useEffect(() => {
    if (loading || !armed.current) return
    armed.current = false
    if ((unread >= 5 || mentions > 0 || pending.length > 0) && shownFor.current !== signature) {
      shownFor.current = signature
      seenSet(signature)
      setOpen(true)
    }
  }, [loading, unread, mentions, pending.length, signature])

  if (!open || digestOpen || !digestChecked) return null
  const top = [...important].sort((a, b) => (b.mentions || 0) - (a.mentions || 0) || b.unread_count - a.unread_count).slice(0, 4)
  const go = (url) => {
    setOpen(false)
    navigate(url)
  }

  return (
    <div className="fixed inset-0 z-[87] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={tr("Пока вас не было")}>
      <div className="absolute inset-0 bg-black/40 animate-fade" onClick={() => setOpen(false)} />
      <div className="relative w-full sm:max-w-[420px] bg-panel sm:rounded-3xl rounded-t-3xl shadow-[var(--shadow)] overflow-hidden animate-sheet sm:animate-pop safe-bottom">
        <div className="relative px-6 pt-6 pb-5 bg-accent text-white overflow-hidden">
          <svg viewBox="0 0 24 24" className="absolute -right-6 -top-6 w-40 h-40 text-white/10" aria-hidden="true">
            <path d="M4 4h3v3h3.5V4h3v3H17V4h3v11a2 2 0 0 1-2 2h-8l-4.5 3.5V17H6a2 2 0 0 1-2-2Z" fill="currentColor" />
          </svg>
          <p className="relative font-display font-bold text-[22px] leading-tight">{tr("Пока вас не было")}</p>
          <div className="relative flex flex-wrap gap-2 mt-3">
            <span className="h-7 px-3 rounded-full bg-white/20 text-[13px] font-semibold inline-flex items-center">
              {unread} {plural(unread, 'сообщение', 'сообщения', 'сообщений')} · {important.length} {plural(important.length, 'чат', 'чата', 'чатов')}
            </span>
            {mentions > 0 && <span className="h-7 px-3 rounded-full bg-white text-accent text-[13px] font-bold inline-flex items-center">@ {mentions} {plural(mentions, 'упоминание', 'упоминания', 'упоминаний')}</span>}
            {pending.length > 0 && (
              <span className="h-7 px-3 rounded-full bg-white/20 text-[13px] font-semibold inline-flex items-center gap-1">
                <Icon name="stamp" className="w-3.5 h-3.5" /> {pending.length} {tr("ждут вашей визы")}
              </span>
            )}
          </div>
        </div>
        <ul className="py-2">
          {top.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => go(`/c/${c.id}`)} className="w-full flex items-center gap-3 px-5 py-2.5 hover:bg-hover text-left cursor-pointer">
                <Avatar src={c.avatar} name={c.title} id={c.peer?.id || c.id} size={42} group={c.type === 'group' || c.type === 'channel'} />
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold truncate">{c.title}</span>
                  <span className="block text-[13px] text-muted truncate">{(c.last_message?.text || '').replace(/\*\*|~~|`/g, '')}</span>
                </span>
                {c.mentions > 0 && <span className="w-5 h-5 rounded-full bg-accent text-accent-fg grid place-items-center text-[12px] font-bold">@</span>}
                <span className="min-w-5 h-5 px-1.5 rounded-full bg-accent text-accent-fg text-[11px] font-bold grid place-items-center">{c.unread_count}</span>
              </button>
            </li>
          ))}
          {pending.length > 0 && (
            <li>
              <button type="button" onClick={() => go(`/c/${pending[0].chat_id}?m=${pending[0].id}`)} className="w-full flex items-center gap-3 px-5 py-2.5 hover:bg-hover text-left cursor-pointer">
                <span className="w-[42px] h-[42px] rounded-full bg-accent-soft text-accent-ink grid place-items-center"><Icon name="stamp" /></span>
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold">{tr("Ближайшая виза")}</span>
                  <span className="block text-[13px] text-muted truncate">{pending[0].text}</span>
                </span>
              </button>
            </li>
          )}
        </ul>
        <div className="px-5 pb-5">
          <button type="button" onClick={() => setOpen(false)} className="w-full h-11 rounded-xl bg-raised font-semibold hover:bg-hover cursor-pointer">
            {tr("Понятно")}
          </button>
        </div>
      </div>
    </div>
  )
}

export default CatchUp
