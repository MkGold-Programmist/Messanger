import { getLocale, tr } from '../../lib/i18n.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { useChats } from '../../context/ChatsContext'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'
import { loadFuzzy, mergeById, plainSearch, queryVariants } from '../../lib/search'

const TASK_HINT = { new: 'новая', in_progress: 'в работе', review: 'на проверке', done: 'завершена', deferred: 'отложена' }

// ⌘K / Ctrl+K — командная палитра: любой чат, сотрудник или действие с клавиатуры.
const CommandPalette = ({ onAction, initialOpen = false }) => {
  const { user, isAdmin, updateProfile } = useApp()
  const { chats } = useChats()
  const navigate = useNavigate()
  const [open, setOpen] = useState(initialOpen)
  const [q, setQ] = useState('')
  const [fz, setFz] = useState(null) // нечёткий поиск — догружается при первом открытии
  const [people, setPeople] = useState([])
  const [work, setWork] = useState(null)
  const [index, setIndex] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    const onOpen = () => setOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('bastion:palette', onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('bastion:palette', onOpen)
    }
  }, [])

  useEffect(() => {
    if (open && !fz) loadFuzzy().then((f) => setFz(() => f)).catch(() => {})
  }, [open, fz])

  useEffect(() => {
    if (open) {
      setQ('')
      setIndex(0)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open])

  useEffect(() => {
    const term = q.trim()
    if (!open || term.length < 2) {
      setPeople([])
      setWork(null)
      return
    }
    let alive = true
    const t = setTimeout(() => {
      const qs = queryVariants(term)
      Promise.all(qs.map((v) => api.get('/api/users', { q: v, limit: 5 }).catch(() => []))).then((ls) => alive && setPeople(mergeById(...ls)))
      Promise.all(qs.map((v) => api.get('/api/search/work', { q: v }).catch(() => null))).then((rs) => {
        if (!alive) return
        const ok = rs.filter(Boolean)
        if (!ok.length) return
        const keys = Object.keys(ok[0])
        setWork(Object.fromEntries(keys.map((k) => [k, mergeById(...ok.map((r) => r[k]))])))
      })
    }, 180)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, open])

  const items = useMemo(() => {
    const term = q.trim().toLowerCase()
    const dark = document.documentElement.classList.contains('dark')
    const allActions = [
      {id:'a-hub',icon:'grid',label:tr('Рабочий центр: важное, уведомления, черновики'),run:()=>window.dispatchEvent(new CustomEvent('cw:hub',{detail:'inbox'}))},
      { id: 'a-group', icon: 'users', label: tr('Новая группа'), run: () => onAction('group') },
      { id: 'a-channel', icon: 'megaphone', label: tr('Новый канал'), run: () => onAction('channel') },
      { id: 'a-secret', icon: 'lock', label: tr('Новый секретный чат'), run: () => onAction('secret') },
      { id: 'a-mentions', icon: 'mention', label: tr('Мои упоминания'), run: () => onAction('mentions') },
      { id: 'a-drafts', icon: 'draft', label: tr('Черновики сообщений'), run: () => onAction('drafts') },
      { id: 'a-deals', icon: 'stamp', label: tr('Дела: визы и поручения'), run: () => onAction('deals') },
      { id: 'a-today', icon: 'briefcase', label: tr('Работа: дела на сегодня и договорённости'), run: () => navigate('/work') },
      { id: 'a-tasks', icon: 'tasks', label: tr('Задачи'), run: () => navigate('/tasks') },
      { id: 'a-crm', icon: 'funnel', label: tr('Сделки и клиенты (CRM)'), run: () => navigate('/crm') },
      { id: 'a-people', icon: 'users', label: tr('Сотрудники'), run: () => navigate('/people') },
      { id: 'a-feed', icon: 'feed', label: tr('Живая лента'), run: () => navigate('/feed') },
      { id: 'a-wiki', icon: 'book', label: tr('База знаний'), run: () => navigate('/wiki') },
      { id: 'a-digest', icon: 'sunrise', label: tr('Утренняя сводка'), run: () => window.dispatchEvent(new Event('bastion:digest')) },
      { id: 'a-settings', icon: 'settings', label: tr('Настройки'), run: () => navigate('/settings') },
      { id: 'a-theme', icon: dark ? 'sun' : 'moon', label: dark ? tr("Светлая тема") : tr("Тёмная тема"), run: () => updateProfile({ theme: dark ? 'light' : 'dark' }) },
      isAdmin && { id: 'a-admin', icon: 'shield', label: tr('Центр безопасности'), run: () => navigate('/admin') },
    ].filter(Boolean)
    // Опечатки и «не та раскладка» прощаются: «yfcnhjqrb» найдёт «Настройки».
    const find = (list, keys, get) => (fz ? fz(list, keys) : plainSearch(list, get))
    const actions = term ? find(allActions, ['label'], (a) => a.label)(term, 6) : allActions
    const chatItems = (term ? find(chats, ['title', 'peer.username','peer.display_name'], (c) => [c.title,c.peer?.username,c.peer?.display_name].filter(Boolean).join(' '))(term, 12) : chats.slice(0, 5))
      .map((c) => ({
        id: `c-${c.id}`,
        avatar: c,
        label: c.title,
        hint: c.unread_count ? `${c.unread_count} непрочитанных` : c.type === 'group' ? 'группа' : c.type === 'channel' ? 'канал' : c.type === 'secret' ? 'секретный чат' : '',
        run: () => navigate(`/c/${c.id}`),
      }))
    const known = new Set(chats.map((c) => c.peer?.id).filter(Boolean))
    const peopleItems = people
      .filter((p) => p.id !== user?.id && !known.has(p.id))
      .map((p) => ({
        id: `u-${p.id}`,
        person: p,
        label: p.display_name,
        hint: p.position || `@${p.username}`,
        run: async () => {
          const chat = await api.post('/api/chats/direct', { user_id: p.id })
          navigate(`/c/${chat.id}`)
        },
      }))
    const w = term.length >= 2 && work ? work : null
    const workGroups = w
      ? [
          ['Задачи', w.tasks.map((t) => ({ id: `t-${t.id}`, icon: 'tasks', label: t.title, hint: TASK_HINT[t.status] || '', run: () => navigate(`/tasks/${t.id}`) }))],
          ['Сделки', w.deals.map((d) => ({ id: `d-${d.id}`, icon: 'funnel', label: d.title, hint: d.amount ? `${d.amount.toLocaleString(getLocale())} ${d.currency || ''}` : '', run: () => navigate(`/crm/${d.id}`) }))],
          ['Клиенты', w.contacts.map((c) => ({ id: `k-${c.id}`, icon: 'user', label: c.name, hint: c.company || '', run: () => navigate('/crm', { state: { contactQuery: c.name } }) }))],
          ['Встречи', w.events.map((e) => ({ id: `e-${e.id}`, icon: 'calendar', label: e.title, hint: new Date(e.starts_at).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' }), run: () => navigate('/calendar', { state: { openEvent: e.id } }) }))],
          ['База знаний', w.wiki.map((p) => ({ id: `w-${p.id}`, emoji: p.icon || '📄', label: p.title, sub: p.snippet, run: () => navigate(`/wiki/${p.id}`) }))],
          ['Лента', w.posts.map((p) => ({ id: `p-${p.id}`, icon: 'feed', label: p.text.split('\n')[0], run: () => navigate('/feed') }))],
        ].filter(([, list]) => list.length)
      : []
    const groups = []
    if (chatItems.length) groups.push(['Чаты', chatItems])
    if (peopleItems.length) groups.push(['Сотрудники', peopleItems])
    groups.push(...workGroups)
    if (actions.length) groups.push(['Действия', actions])
    return groups
  }, [q, fz, chats, people, work, isAdmin, navigate, onAction, updateProfile, user?.id])

  const flat = items.flatMap(([, list]) => list)

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [index])

  if (!open) return null

  const run = (item) => {
    setOpen(false)
    item?.run()
  }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setIndex((i) => Math.min(flat.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(flat[index])
    } else if (e.key === 'Escape') setOpen(false)
  }

  let n = -1
  return (
    <div className="fixed inset-0 z-[88] flex items-start justify-center pt-[12vh] px-3" role="dialog" aria-modal="true" aria-label={tr("Командная палитра")}>
      <div className="absolute inset-0 bg-black/40 animate-fade" onClick={() => setOpen(false)} />
      <div className="relative w-full max-w-[560px] rounded-2xl bg-panel border border-line shadow-[var(--shadow)] overflow-hidden animate-pop">
        <div className="flex items-center gap-3 px-4 border-b border-line">
          <Icon name="search" className="w-5 h-5 text-muted" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setIndex(0)
            }}
            onKeyDown={onKeyDown}
            placeholder={tr("Чаты, люди, задачи, сделки, встречи, база знаний…")}
            className="flex-1 h-14 bg-transparent outline-none focus-visible:outline-none text-[16px] placeholder:text-faint"
            aria-label={tr("Команда")}
          />
          <kbd className="text-[11px] font-semibold text-muted border border-line rounded-md px-1.5 py-0.5">Esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-2">
          {flat.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">{tr("Ничего не найдено")}</p>}
          {items.map(([title, list]) => (
            <section key={title}>
              <p className="px-4 pt-2 pb-1 text-[12px] font-semibold text-muted">{title}</p>
              {list.map((item) => {
                n += 1
                const i = n
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-index={i}
                    onMouseMove={() => setIndex(i)}
                    onClick={() => run(item)}
                    className={`w-full flex items-center gap-3 px-4 py-2 text-left cursor-pointer ${i === index ? 'bg-accent-soft' : ''}`}
                  >
                    {item.avatar ? (
                      <Avatar src={item.avatar.avatar} name={item.avatar.title} id={item.avatar.peer?.id || item.avatar.id} size={32} saved={item.avatar.is_saved} group={item.avatar.type === 'group' || item.avatar.type === 'channel'} />
                    ) : item.person ? (
                      <Avatar src={item.person.avatar} name={item.person.display_name} id={item.person.id} size={32} />
                    ) : item.emoji ? (
                      <span className="w-8 h-8 rounded-lg bg-raised grid place-items-center text-lg">{item.emoji}</span>
                    ) : (
                      <span className="w-8 h-8 rounded-lg bg-raised grid place-items-center text-muted">
                        <Icon name={item.icon} className="w-[18px] h-[18px]" />
                      </span>
                    )}
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold truncate">{item.label}</span>
                      {item.sub && <span className="block text-[12px] text-muted truncate">{item.sub}</span>}
                    </span>
                    {item.hint && <span className="text-[12px] text-muted shrink-0">{item.hint}</span>}
                    {i === index && <kbd className="text-[11px] text-muted">↵</kbd>}
                  </button>
                )
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

export default CommandPalette
