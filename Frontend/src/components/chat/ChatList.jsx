import ChatSkeleton from './ChatSkeleton'
import { useStudio, updateStudio } from '../../lib/studio'
import { tr } from '../../lib/i18n.js'
import TabArt from '../ui/TabArt'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { listTime } from '../../lib/format'
import { useApp } from '../../context/AppContext'
import { useChats } from '../../context/ChatsContext'
import { Avatar, Badge, Empty, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import NewGroupModal from './NewGroupModal'
import DealsPanel from './DealsPanel'
import { prefetchRoute } from '../../lib/nav'
import { prefetchChat } from '../../lib/chatCache'
import { SecretChatModal } from './SecretChat'
import { FolderEditor, PopMenu } from './FolderTools'
import HScroll from '../ui/HScroll'
import { ChatStories, StoryAvatarRing, StoryStack } from '../social/StoryStrip'
import { inFolder, MUTE_OPTIONS, readAll, setMute } from '../../lib/folders'
import { loadFuzzy, mergeById, plainSearch, searchRemote } from '../../lib/search'
import { CHAT_FILTERS, filterChats } from '../../lib/chatFilters'
import { useStable } from '../../lib/useStable'

const EMPTY = {
  unread: ['checks', 'Всё прочитано', 'Новые сообщения появятся здесь.'],
  mentions: ['mention', 'Нет новых упоминаний', 'Здесь появятся чаты, в которых вас упомянули.'],
  drafts: ['draft', 'Нет черновиков', 'Начните писать в обычном чате и вернитесь к сообщению позже.'],
  channel: ['megaphone', 'Пока нет каналов', 'Создайте канал, чтобы делиться новостями с командой.'],
}

const Highlight = ({ text, term }) => {
  if (!term) return text
  const i = text.toLowerCase().indexOf(term.toLowerCase())
  if (i < 0) return text
  return (
    <>
      {text.slice(0, i)}
      <mark className="bg-accent/25 text-inherit rounded px-0.5">{text.slice(i, i + term.length)}</mark>
      {text.slice(i + term.length)}
    </>
  )
}

// memo: при обновлении списка перерисовываются только изменившиеся строки.
const ChatRow = memo(function ChatRow({ chat, active, onOpen, meId, onMenu, compact, index = 0 }) {
  const press = useRef(null)
  const hover = useRef(null)
  useEffect(() => {
    const cancel = () => clearTimeout(hover.current)
    return cancel
  }, [chat.id])
  const avatarSize = compact ? 40 : 50
  const last = chat.last_message
  const draft = chat.type !== 'secret' && !active && chat.draft?.trim()
  const typing = chat.typing?.length > 0
  const mine = last && last.sender_id === meId
  let preview = (last?.text || (chat.type !== 'direct' ? tr("Чат создан") : tr("Нет сообщений"))).replace(/\*\*|~~|```|`/g, '')
  if (last && chat.type === 'group' && last.kind !== 'system' && last.sender_name) preview = `${mine ? tr("Вы") : last.sender_name.split(' ')[0]}: ${preview}`

  return (
    <button
      type="button"
      onClick={() => onOpen(chat)}
      // Строки появляются «волной» один раз — при монтировании (новый чат, смена папки).
      style={index < 14 ? { animationDelay: `${index * 12}ms` } : undefined}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse' && !active) {
          clearTimeout(hover.current)
          hover.current = setTimeout(() => {
            prefetchRoute('/c')
            prefetchChat(chat.id)
          }, 130)
        }
      }}
      onPointerLeave={() => clearTimeout(hover.current)}
      onPointerDown={() => clearTimeout(hover.current)}
      onTouchStart={(e) => {
        prefetchRoute('/c')
        const t = e.touches[0]
        clearTimeout(press.current)
        press.current = setTimeout(() => {
          press.current = 'fired'
          navigator.vibrate?.(12)
          onMenu?.(chat, { x: t.clientX, y: t.clientY })
        }, 450)
      }}
      onTouchMove={() => press.current !== 'fired' && clearTimeout(press.current)}
      onTouchCancel={()=>{clearTimeout(press.current);press.current=null}}
      onTouchEnd={(e) => {
        if (press.current === 'fired') e.preventDefault()
        else clearTimeout(press.current)
        press.current = null
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        if (press.current === 'fired') return
        onMenu?.(chat, { x: e.clientX, y: e.clientY })
      }}
      data-unread={chat.unread_count > 0 && !chat.is_muted}
      aria-current={active ? 'page' : undefined}
      className={`row-in chat-row relative w-full flex items-center gap-3 px-2.5 py-2 rounded-2xl text-left transition-colors cursor-pointer ${active ? 'cw-current' : 'hover:bg-hover'}`}
    >
      <StoryAvatarRing userId={chat.type === 'direct' && !chat.is_saved ? chat.peer?.id : null} size={avatarSize}>
        <Avatar src={chat.avatar} name={chat.title} id={chat.peer?.id || chat.id} size={avatarSize} online={chat.peer?.online} saved={chat.is_saved} group={chat.type === 'group' || chat.type === 'channel'} />
      </StoryAvatarRing>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-1.5">
          {chat.type === 'secret' && <Icon name="lock" className={`w-4 h-4 shrink-0 ${active ? '' : 'text-ok'}`} strokeWidth={2.4} />}
          {(chat.type === 'group' || chat.type === 'channel') && <Icon name={chat.type === 'channel' ? 'megaphone' : 'users'} className={`w-4 h-4 shrink-0 ${active ? '' : 'text-muted'}`} />}
          <span className="cw-chat-name truncate">{chat.title}</span>
          {chat.ttl_seconds > 0 && <Icon name="timer" className={`w-3.5 h-3.5 shrink-0 ${active ? '' : 'text-seal'}`} />}
          {chat.is_muted && <Icon name="bellOff" className={`w-3.5 h-3.5 shrink-0 ${active ? '' : 'text-faint'}`} />}
          <span className={`ml-auto flex items-center gap-1 text-xs shrink-0 ${active ? 'text-accent-ink' : 'text-muted'}`}>
            {!draft && mine && last.kind !== 'system' && <Icon name={last.is_read ? 'checks' : 'check'} className={`w-4 h-4 ${active ? '' : 'text-accent-ink'}`} strokeWidth={2.2} />}
            {listTime((draft && chat.draft_at) || last?.created_at || chat.last_activity_at)}
          </span>
        </span>
        <span className="flex items-center gap-2 mt-0.5">
          <span className={`flex-1 truncate text-[14px] ${typing ? 'text-accent-ink' : 'text-muted'}`}>
            {typing ? (chat.type === 'group' ? tr("{value0} печатает…", { value0: chat.typing[0].split(' ')[0] }) : tr("печатает…")) : draft ? (
              <><span className="font-semibold text-accent-ink">{tr("Черновик")}</span> · {draft}</>
            ) : preview}
          </span>
          {chat.is_pinned && !chat.unread_count && <Icon name="pin" className={`w-3.5 h-3.5 shrink-0 rotate-45 ${active ? '' : 'text-faint'}`} />}
          {chat.mentions > 0 && (
            <span className={`w-5 h-5 rounded-full grid place-items-center text-[12px] font-bold bg-accent text-accent-fg`} title={tr("Вас упомянули")}>
              @
            </span>
          )}
          {chat.unread_count > 0 && <Badge muted={chat.is_muted}>{chat.unread_count}</Badge>}
        </span>
      </span>
    </button>
  )
})

const ChatList = ({ activeId, onOpenMessage }) => {
  const { user, workspace, toast } = useApp()
  const { chats, loading, upsertChat, pending, patchChat, markChatsRead } = useChats()
  const { compactChats } = useStudio()
  const [folders, setFolders] = useState([])
  const [editor, setEditor] = useState(null) // { folder } | null
  const [menu, setMenu] = useState(null) // { at, items }
  useEffect(() => {
    api.get('/api/folders').then(setFolders).catch(() => {})
  }, [])
  const navigate = useNavigate()
  const [folder, setFolder] = useState('all')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [searching, setSearching] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(null)
  const [secretOpen, setSecretOpen] = useState(false)
  const searchRef = useRef(null)
  const scrollRef = useRef(null)
  const stripRef = useRef(null)
  const [stripOut, setStripOut] = useState(false)

  // Команды из палитры (⌘K).
  useEffect(() => {
    const onAction = (e) => {
      const a = e.detail
      if (a === 'group' || a === 'channel') setGroupOpen(a)
      if (a === 'secret') setSecretOpen(true)
      if (['deals', 'mentions', 'drafts'].includes(a)) {
        setQuery('')
        setFolder(a === 'deals' ? 'visas' : a)
      }
    }
    window.addEventListener('bastion:action', onAction)
    return () => window.removeEventListener('bastion:action', onAction)
  }, [])

  const term = query.trim()
  // Свои чаты ищем сразу на устройстве: с опечатками и в «не той» раскладке.
  const [fz, setFz] = useState(null)
  useEffect(() => {
    if (term && !fz) loadFuzzy().then((f) => setFz(() => f)).catch(() => {})
  }, [term, fz])
  const localSearch = useMemo(() => (fz ? fz(chats, ['title', 'peer.username']) : plainSearch(chats, (c) => c.title)), [chats, fz])
  const localChats = useMemo(() => (term ? localSearch(term, 12) : []), [term, localSearch])

  // Ряд историй уехал за верхний край — в шапке появляется «стопка» аватаров.
  useEffect(() => {
    const el = stripRef.current
    const root = scrollRef.current
    if (!el || !root || typeof IntersectionObserver !== 'function') return
    const io = new IntersectionObserver(([e]) => setStripOut(e.intersectionRatio < 0.35 && e.boundingClientRect.top < (e.rootBounds?.top ?? 0) + 4), { root, threshold: [0, 0.35, 1] })
    io.observe(el)
    return () => io.disconnect()
  }, [term, folder])

  useEffect(() => {
    if (!term) {
      setResults(null)
      return
    }
    let alive = true
    const controller = new AbortController()
    setSearching(true)
    // Сервер добавляет людей и сообщения. Запрос в «не той» раскладке (ghbdtn) ищется в обеих.
    setResults({ chats: [], users: [], messages: [] })
    const t = setTimeout(() => {
      searchRemote(term, q => api.get('/api/search', { q }, { signal: controller.signal }))
        .then(data => { if (alive) setResults(data) })
        .finally(() => alive && setSearching(false))
    }, 250)
    return () => {
      alive = false
      controller.abort()
      clearTimeout(t)
    }
  }, [term, attempt])

  const foundChats = useMemo(() => mergeById(localChats, results?.chats), [localChats, results])

  const counts = useMemo(
    () => ({
      unread: filterChats(chats, 'unread').length,
      mentions: filterChats(chats, 'mentions').length,
      drafts: chats.filter((c) => !c.is_archived && c.type !== 'secret' && c.draft?.trim()).length,
      archive: chats.filter((c) => c.is_archived).reduce((s, c) => s + c.unread_count, 0),
    }),
    [chats],
  )

  const custom = useMemo(() => folders.find((f) => `f${f.id}` === folder), [folders, folder])
  const folderUnread = useMemo(() => {
    const out = {}
    for (const f of folders) out[f.id] = chats.filter((c) => inFolder(f, c) && c.unread_count > 0 && !c.is_muted).length
    return out
  }, [folders, chats])

  const visible = useMemo(() => {
    if (custom) return chats.filter((c) => inFolder(custom, c))
    return filterChats(chats, folder)
  }, [chats, folder, custom])

  const markRead = async (list) => {
    const ids = list.filter((c) => c.unread_count > 0).map((c) => c.id)
    if (!ids.length) return toast(tr("Всё уже прочитано"))
    try {
      await readAll(ids)
      markChatsRead(ids)
      toast(tr("Прочитано чатов: {value0}", { value0: ids.length }))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const pref = async (chat, patch, optimistic) => {
    patchChat(chat.id, optimistic || patch)
    try {
      const summary = await api.patch(`/api/chats/${chat.id}/prefs`, patch)
      if (summary?.id) patchChat(chat.id, summary)
    } catch (e) {
      patchChat(chat.id, Object.fromEntries(Object.keys(optimistic || patch).map((key) => [key, chat[key]])))
      toast(e.message, 'error')
    }
  }
  const mute = async (chat, seconds) => {
    patchChat(chat.id, { is_muted: seconds !== 0 })
    try {
      const summary = await setMute(chat.id, seconds)
      if (summary?.id) patchChat(chat.id, summary)
    } catch (e) {
      patchChat(chat.id, { is_muted: chat.is_muted })
      toast(e.message, 'error')
    }
  }
  const toggleInFolder = async (f, chat) => {
    const ids = f.chat_ids.includes(chat.id) ? f.chat_ids.filter((x) => x !== chat.id) : [...f.chat_ids, chat.id]
    try {
      setFolders(await api.putJson(`/api/folders/${f.id}`, { title: f.title, emoji: f.emoji, include: f.include, chat_ids: ids }))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const openChat = useStable((c) => navigate(`/c/${c.id}`))
  const openFound = useStable((c) => {
    setQuery('')
    navigate(`/c/${c.id}`)
  })
  const chatMenu = useStable((chat, at) => {
    const items = []
    if (chat.unread_count > 0) items.push({ label: tr("Прочитать"), icon: 'checks', run: () => markRead([chat]) })
    items.push({ label: chat.is_pinned ? tr("Открепить") : tr("Закрепить"), icon: 'pin', run: () => pref(chat, { is_pinned: !chat.is_pinned }) })
    if (!chat.is_saved) {
      if (chat.is_muted) items.push({ label: tr("Включить уведомления"), icon: 'bell', run: () => mute(chat, 0) })
      else {
        items.push({ heading: 'Без звука' })
        MUTE_OPTIONS.forEach(([sec, label]) => items.push({ label, icon: 'bellOff', run: () => mute(chat, sec) }))
      }
      items.push({ divider: true })
      items.push({ label: chat.is_archived ? tr("Вернуть из архива") : tr("В архив"), icon: 'archive', run: () => pref(chat, { is_archived: !chat.is_archived }) })
    }
    if (folders.length) {
      items.push({ heading: tr("Папки") })
      folders.forEach((f) => items.push({ label: f.title, emoji: f.emoji || '📁', checked: f.chat_ids.includes(chat.id), run: () => toggleInFolder(f, chat) }))
    }
    items.push({ label: tr("Новая папка с этим чатом"), icon: 'folder', run: () => setEditor({ folder: null, seed: [chat.id] }) })
    setMenu({ at, items })
  })
  const tabMenu = (id, at) => {
    const f = folders.find((x) => `f${x.id}` === id)
    const list = f ? chats.filter((c) => inFolder(f, c)) : filterChats(chats, id)
    const items = [{ label: tr("Прочитать все"), icon: 'checks', run: () => markRead(list) }]
    if (f) {
      items.push({ label: tr("Изменить папку"), icon: 'edit', run: () => setEditor({ folder: f }) })
      items.push({
        label: tr("Удалить папку"),
        icon: 'trash',
        danger: true,
        run: async () => {
          try {
            setFolders(await api.del(`/api/folders/${f.id}`))
            if (folder === id) setFolder('all')
          } catch (e) {
            toast(e.message, 'error')
          }
        },
      })
    } else items.push({ label: tr("Новая папка"), icon: 'folder', run: () => setEditor({ folder: null }) })
    setMenu({ at, items })
  }

  const openUser = async (u) => {
    try {
      const chat = await api.post('/api/chats/direct', { user_id: u.id })
      upsertChat(chat)
      setQuery('')
      navigate(`/c/${chat.id}`)
    } catch (e) {
      toast(e.message,'error')
    }
  }

  return (
    <div className="h-full flex flex-col bg-panel list-ambient cw-inbox" data-compact={compactChats}>
      <header className="px-3 pt-3 pb-2 safe-top">
        <div className="flex items-center gap-2 mb-3 px-1">
          <h1 className="font-display font-bold text-[23px] flex-1 truncate">{workspace?.name || tr("Чаты")}</h1>
          <button type="button" aria-label={tr("Список папок")} title={tr("Папки и фильтры")} className="grid place-items-center w-10 h-10 text-muted hover:bg-hover rounded-xl cursor-pointer"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              const items = CHAT_FILTERS.map((f) => ({
                label: f.label, icon: f.icon, checked: folder === f.id,
                run: () => { setQuery(''); setFolder(f.id) },
              }))
              items.push({ divider: true }, { label: tr('Компактный список чатов'), checked: compactChats, icon: 'list', run: () => updateStudio({ compactChats: !compactChats }) })
              folders.forEach((f) => items.push({
                label: f.title, emoji: f.emoji || '📁', checked: folder === 'f' + f.id,
                run: () => { setQuery(''); setFolder('f' + f.id) },
              }))
              items.push({ divider: true }, { label: tr("Создать папку"), icon: 'plus', run: () => setEditor({ folder: null }) })
              setMenu({ at: { x: rect.left, y: rect.bottom + 6 }, items })
            }}>
            <Icon name="folder" />
          </button>
          <button type="button" className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-panel text-muted px-3 text-xs hover:text-accent-ink cursor-pointer" aria-label={tr("Быстрый переход")} onClick={() => window.dispatchEvent(new Event('bastion:palette'))}>
            <Icon name="command" className="w-4 h-4" /><span className="hidden md:inline">K</span>
          </button>
          {/* Кнопка «Новое» */}
          <div className="relative z-20">
            {menuOpen && (
              <>
                <div className="fixed inset-0" onClick={() => setMenuOpen(false)} />
                <div className="absolute top-12 right-0 w-60 p-1.5 rounded-2xl glass-strong border border-glass animate-pop origin-top-right">
                  <button type="button" className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-hover text-sm font-semibold cursor-pointer" onClick={() => { setMenuOpen(false); setGroupOpen('group') }}>
                    <Icon name="users" className="text-muted" /> {tr("Новая группа")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-hover text-sm font-semibold cursor-pointer" onClick={() => { setMenuOpen(false); setGroupOpen('channel') }}>
                    <Icon name="megaphone" className="text-muted" /> {tr("Новый канал")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-hover text-sm font-semibold cursor-pointer" onClick={() => { setMenuOpen(false); setSecretOpen(true) }}>
                    <Icon name="lock" className="text-ok" /> {tr("Секретный чат")}
                  </button>
                  <button type="button" className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-hover text-sm font-semibold cursor-pointer" onClick={() => { setMenuOpen(false); navigate('/people') }}>
                    <Icon name="user" className="text-muted" /> {tr("Написать сотруднику")}
                  </button>
                </div>
              </>
            )}
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="sheen w-10 h-10 rounded-xl select-grad text-accent-fg grid place-items-center glow-accent hover:brightness-110 hover:-translate-y-0.5 active:scale-95 transition cursor-pointer"
              aria-label={tr("Создать")} aria-expanded={menuOpen}
            >
              <Icon name={menuOpen ? 'x' : 'edit'} className="w-5 h-5" />
            </button>
          </div>

        </div>
        <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Icon name="search" className="w-[18px] h-[18px] absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder={tr("Чаты, люди и сообщения")}
            className="w-full h-10 pl-10 pr-9 rounded-full field-glass border border-transparent focus:border-accent focus:bg-panel outline-none text-[15px] placeholder:text-faint transition"
            aria-label={tr("Поиск")}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 grid place-items-center rounded-full text-muted hover:bg-hover cursor-pointer" aria-label={tr("Очистить")}>
              <Icon name="x" className="w-4 h-4" />
            </button>
          )}
        </div>
        <StoryStack show={stripOut && !term && folder === 'all'} />
        </div>
        {!term && (
          <HScroll className="mt-2 -mx-1" innerClassName="gap-1 px-1 py-1" role="tablist" label={tr("Папки")} activeKey={folder} pill>
            {CHAT_FILTERS.map((f) => {
              const count = f.id === 'visas' ? pending.length : counts[f.id]
              if (f.id === 'archive' && folder !== 'archive' && !chats.some((c) => c.is_archived)) return null
              return (
                <button
                  key={f.id}
                  role="tab"
                  aria-selected={folder === f.id}
                  onClick={() => setFolder(f.id)}
                  onContextMenu={(e) => { e.preventDefault(); if (f.id !== 'visas') tabMenu(f.id, { x: e.clientX, y: e.clientY }) }}
                  className={`shrink-0 flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] font-semibold transition-colors duration-300 cursor-pointer ${
                    folder === f.id ? 'text-select-fg' : 'text-muted hover:text-fg hover:bg-hover'
                  }`}
                >
                  <TabArt name={f.icon} />
                  {f.label}
                  {count > 0 && (
                    <span className={`min-w-[18px] h-[18px] px-1 rounded-full text-[11px] grid place-items-center ${folder === f.id ? 'bg-white/25' : f.id === 'visas' ? 'bg-accent text-accent-fg' : 'bg-hover'}`}>{count}</span>
                  )}
                </button>
              )
            })}
            {folders.map((f) => {
              const id = `f${f.id}`
              const count = folderUnread[f.id] || 0
              return (
                <button
                  key={id}
                  role="tab"
                  aria-selected={folder === id}
                  onClick={() => setFolder(id)}
                  onContextMenu={(e) => { e.preventDefault(); tabMenu(id, { x: e.clientX, y: e.clientY }) }}
                  onDoubleClick={() => setEditor({ folder: f })}
                  className={`shrink-0 flex items-center gap-1.5 h-8 px-3 rounded-full text-[13px] font-semibold transition-colors duration-300 cursor-pointer ${folder === id ? 'text-select-fg' : 'text-muted hover:text-fg hover:bg-hover'}`}
                >
                  {f.emoji ? <span aria-hidden="true">{f.emoji}</span> : <TabArt name="folder" />}
                  {f.title}
                  {count > 0 && <span className={`min-w-[18px] h-[18px] px-1 rounded-full text-[11px] grid place-items-center ${folder === id ? 'bg-white/25' : 'bg-hover'}`}>{count}</span>}
                </button>
              )
            })}
            <button
              type="button"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                if (custom) tabMenu(folder, { x: r.left, y: r.bottom + 4 })
                else setEditor({ folder: null })
              }}
              className="shrink-0 w-8 h-8 rounded-full grid place-items-center text-muted hover:bg-hover cursor-pointer"
              aria-label={custom ? tr("Настроить папку") : tr("Новая папка")}
              title={custom ? tr("Настроить папку") : tr("Новая папка")}
            >
              <Icon name={custom ? 'more' : 'plus'} className="w-4 h-4" />
            </button>
          </HScroll>
        )}
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-1.5 pb-4">
        {!term && folder === 'all' && (
          <div ref={stripRef}>
            <ChatStories />
          </div>
        )}
        {term ? (
          searching && !results ? (
            <div className="py-10 grid place-items-center"><Spinner /></div>
          ) : results ? (
            <div className="space-y-4 pt-1">
              {searching && <div role="status" aria-label={tr("Загрузка…")} className="grid place-items-center py-2"><Spinner /></div>}
              {results.error && (
                <div role="status" className="mx-2 flex items-center gap-2 rounded-xl bg-raised p-3 text-sm">
                  <span className="flex-1">{results.error === 'offline' ? tr("Нет связи с сервером. Проверьте подключение.") :
                    results.error === 'partial' ? tr("Часть результатов недоступна") : tr("Не удалось выполнить поиск")}</span>
                  <button type="button" className="p-2 font-semibold text-accent-ink" onClick={() => setAttempt(n => n + 1)}>{tr("Повторить")}</button>
                </div>
              )}
              {foundChats.length > 0 && (
                <section>
                  <h3 className="px-3 py-1 text-[13px] font-bold text-muted">{tr("Чаты")}</h3>
                  {foundChats.map((c) => (
                    <ChatRow compact={compactChats} key={c.id} chat={c} meId={user.id} active={c.id === activeId} onOpen={openFound} />
                  ))}
                </section>
              )}
              {results.users.length > 0 && (
                <section>
                  <h3 className="px-3 py-1 text-[13px] font-bold text-muted">{tr("Сотрудники")}</h3>
                  {results.users.map((u) => (
                    <button key={u.id} type="button" onClick={() => openUser(u)} className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-hover text-left cursor-pointer">
                      <Avatar src={u.avatar} name={u.display_name} id={u.id} size={44} online={u.online} />
                      <span className="min-w-0">
                        <span className="block font-semibold truncate"><Highlight text={u.display_name} term={term} /></span>
                        <span className="block text-[13px] text-muted truncate">@{u.username}{u.position ? `, ${u.position}` : ''}</span>
                      </span>
                    </button>
                  ))}
                </section>
              )}
              {results.messages.length > 0 && (
                <section>
                  <h3 className="px-3 py-1 text-[13px] font-bold text-muted">{tr("Сообщения")}</h3>
                  {results.messages.map((m) => (
                    <button key={m.id} type="button" onClick={() => { setQuery(''); onOpenMessage(m.chat_id, m.id) }} className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-hover text-left cursor-pointer">
                      <Avatar src={m.chat_avatar} name={m.chat_title} id={m.chat_id} size={44} />
                      <span className="flex-1 min-w-0">
                        <span className="flex gap-2">
                          <span className="font-semibold truncate flex-1">{m.chat_title}</span>
                          <span className="text-xs text-muted shrink-0">{listTime(m.created_at)}</span>
                        </span>
                        <span className="block text-[13px] text-muted truncate">
                          {m.sender_name ? `${m.sender_name.split(' ')[0]}: ` : ''}
                          <Highlight text={m.text} term={term} />
                        </span>
                      </span>
                    </button>
                  ))}
                </section>
              )}
              {!searching && !results.error && !foundChats.length && !results.users.length && !results.messages.length && (
                <Empty icon="search" title={tr("Ничего не найдено")} text={tr("Попробуйте другое слово или имя сотрудника.")} />
              )}
            </div>
          ) : null
        ) : loading ? (
          <ChatSkeleton list />
        ) : folder === 'visas' ? (
          <DealsPanel pending={pending} onOpen={onOpenMessage} />
        ) : visible.length === 0 && custom ? (
          <Empty icon="folder" title={tr("В папке пока пусто")} text={tr("Добавьте чаты через «⋯» рядом с папками или правым кликом по чату.")} />
        ) : visible.length === 0 ? (
          <Empty
            icon={EMPTY[folder]?.[0] || 'chat'}
            title={tr(EMPTY[folder]?.[1]) || tr("Здесь пока пусто")}
            text={tr(EMPTY[folder]?.[2]) || tr("Найдите коллегу через поиск или создайте группу для команды.")}
          />
        ) : (
          <>
            {folder === 'unread' && visible.length > 1 && (
              <button type="button" onClick={() => markRead(visible)} className="w-full flex items-center justify-center gap-1.5 h-8 mb-1 rounded-xl text-[13px] font-semibold text-accent-ink hover:bg-accent-soft cursor-pointer">
                <Icon name="checks" className="w-4 h-4" /> {tr("Прочитать все")}
              </button>
            )}
            {visible.map((c, i) => <ChatRow compact={compactChats} key={c.id} index={i} chat={c} meId={user.id} active={c.id === activeId} onOpen={openChat} onMenu={chatMenu} />)}
          </>
        )}
      </div>

      <SecretChatModal open={secretOpen} onClose={() => setSecretOpen(false)} />
      {menu && <PopMenu at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
      <FolderEditor
        open={!!editor}
        folder={editor?.folder ? editor.folder : editor?.seed ? { title: '', emoji: '📁', include: [], chat_ids: editor.seed, _new: true } : null}
        chats={chats}
        toast={toast}
        onClose={() => setEditor(null)}
        onSaved={(list) => {
          setFolders(list)
          if (!editor?.folder?.id && list.length) setFolder(`f${list[list.length - 1].id}`)
        }}
      />
      <NewGroupModal
        open={!!groupOpen}
        kind={groupOpen || 'group'}
        onClose={() => setGroupOpen(null)}
        onCreated={(chat) => {
          setGroupOpen(null)
          upsertChat(chat)
          navigate(`/c/${chat.id}`)
        }}
      />
    </div>
  )
}

export default ChatList
