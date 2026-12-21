import ChatSkeleton from './ChatSkeleton'
import { tr } from '../../lib/i18n.js'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { dayLabel, isSameDay, lastSeen, membersLabel, plural, scheduleLabel, timeHM, ttlShort } from '../../lib/format'
import { useApp } from '../../context/AppContext'
import { useChats } from '../../context/ChatsContext'
import { Avatar, IconButton, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import { buildTimeline, recentMessages, nextExpiry } from '../../lib/timeline.js'
import HistoryBlock from './HistoryBlock'
import MessageBubble from './MessageBubble'
import Composer from './Composer'
import ChatBackdrop from './ChatBackdrop'
import ThreadPanel from './ThreadPanel'
import { ContextMenu, ForwardModal, ViewsModal } from './MessageMenus'
import ChatSearchBar from './ChatSearchBar'
import { toggleReaction } from '../../lib/messageSearch'
import { ChecklistModal, PollModal, RemindModal, ScheduledModal } from './ChatExtras'
import { decryptFor, encryptFor, isCipher, secretState } from '../../lib/e2e'
import { prepareChatMedia } from '../../lib/mediaBudget'
import { MAX_UPLOAD_MB, uploadFile } from '../../lib/files'
import { getCachedChat, pendingChat, rememberChat } from '../../lib/chatCache'
import { stickerFromCache } from '../../lib/stickers'
import { AI_LANGS, setGifs } from '../../lib/extras'
import { startCall } from '../../lib/calls'
import { parseLocation, shortPreview } from '../../lib/rich'
import { AiModal, HistoryModal, LangPicker, QuoteModal } from './MessageTools'
import { enqueue, flushOutbox, hasQueued, newClientId, useOutbox } from '../../lib/outbox'
import { TopicBar, TopicModal } from './Topics'
import { useStable } from '../../lib/useStable'
import { commitmentAction } from '../../lib/commitments'
import { measureFrom } from '../../lib/perfmark'
import { canSpeak, speak } from '../../lib/speech'

// Окна, которые открываются по нажатию, грузятся отдельно — чат открывается быстрее.
const ChatInfo = lazy(() => import('./ChatInfo'))
const TaskForm = lazy(() => import('../work/TaskForm'))

const SECRET_HINT = {
  waiting: 'Ждём, пока собеседник откроет секретный чат на своём устройстве',
  elsewhere: 'Этот секретный чат открыт на другом вашем устройстве — здесь его не прочитать',
  error: 'Не удалось подготовить ключи шифрования на этом устройстве',
}


// _key — ключ отрисовки: у отправленного сообщения он остаётся временным id, чтобы при
// подмене на ответ сервера React не пересоздавал пузырь (фото и видео не мигали).
const mergeMessages = (list, incoming) => {
  if (!incoming.length) return list
  const map = new Map(list.map((m) => [m.id, m]))
  for (const m of incoming) map.set(m.id, { ...map.get(m.id), ...m })
  return [...map.values()].sort((a, b) => (typeof a.id === 'string' ? Infinity : a.id) - (typeof b.id === 'string' ? Infinity : b.id))
}

// Превью ответа в оптимистичном сообщении — как его потом пришлёт сервер.
const replyPreview = (r) => ({
  id: r.id,
  sender_name: r.sender?.display_name,
  text: shortPreview(r),
  quote: r._quote || null,
  ...(r._fromChat ? { chat_id: r.chat_id, chat_title: r._fromChat } : {}),
})

const TypingDots = () => (
  <span className="inline-flex gap-0.5 mr-1 align-middle">
    <span className="typing-dot w-1 h-1 rounded-full bg-current" />
    <span className="typing-dot w-1 h-1 rounded-full bg-current" />
    <span className="typing-dot w-1 h-1 rounded-full bg-current" />
  </span>
)

const QUICK_PREVIEW = { sticker: 'Стикер', location: '📍 Геопозиция', gif: 'GIF' }

// Сообщения по дням: плашка даты «липнет» к верху, пока листаешь этот день (как в Telegram).
// Ключ секции — сама дата, а не id первого сообщения: иначе при догрузке истории того же
// дня ключ менялся, React пересоздавал весь день и сообщения «исчезали и появлялись».
const dayKey = (iso) => {
  const d = new Date(iso || Date.now())
  return Number.isNaN(d.getTime()) ? 'd?' : `d${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}
const ChatView = ({ chatId, jumpTo, onJumpDone }) => {
  const { user, workspace, toast } = useApp()
  const { chats, receipts, patchChat, upsertChat, refresh: refreshChats, attachChat, detachChat, refreshPending } = useChats()
  const navigate = useNavigate()
  const location = useLocation()
  const summary = chats.find((c) => c.id === chatId)

  const [details, setDetails] = useState(null)
  const [messages, setMessages] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [inHistory, setInHistory] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [readState, setReadState] = useState({})
  const [typing, setTyping] = useState([])
  const [replyTo, setReplyTo] = useState(null)
  const [editing, setEditing] = useState(null)
  const [menu, setMenu] = useState(null)
  const [viewsFor, setViewsFor] = useState(null)
  const [forwarding, setForwarding] = useState(null)
  const [infoOpen, setInfoOpen] = useState(false)
  const [pollOpen, setPollOpen] = useState(false)
  const [checklistOpen, setChecklistOpen] = useState(false)
  const [scheduledOpen, setScheduledOpen] = useState(false)
  const [scheduledCount, setScheduledCount] = useState(0)
  const [search, setSearch] = useState(null)
  const [reminding, setReminding] = useState(null)
  const [taskFrom, setTaskFrom] = useState(null)
  const [attachFile, setAttachFile] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [highlight, setHighlight] = useState(null)
  const [atBottom, setAtBottom] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const [unreadFrom, setUnreadFrom] = useState(null)
  const [threadOf, setThreadOf] = useState(null)
  const [selected, setSelected] = useState(null) // null — обычный режим, Set — выбор сообщений
  const [slowLocal, setSlowLocal] = useState(0)
  const [historyFor, setHistoryFor] = useState(null)
  const [quoting, setQuoting] = useState(null)
  const [langFor, setLangFor] = useState(null)
  const [translations, setTranslations] = useState({})
  const [aiOpen, setAiOpen] = useState(false)
  const [insert, setInsert] = useState(null)

  const scrollRef = useRef(null)
  const paneRef = useRef(null)
  const topRef = useRef(null)
  const botRef = useRef(null)
  const syncRef = useRef(null)
  const stickRef = useRef(true)
  const anchorRef = useRef(null)
  const olderRequest = useRef(null)
  useEffect(() => {
    const cancel = () => olderRequest.current?.abort()
    return cancel
  }, [])
  const [anchorId, setAnchorId] = useState(null)

  const chat = details ? { ...details, ...summary } : summary
  const isChannel = chat?.type === 'channel'
  const isGroup = chat?.type === 'group' || isChannel
  const secure = !!workspace?.secure_mode && !workspace?.allow_copy
  const isChatAdmin = ['owner', 'admin'].includes(chat?.my_role)
  const slowMode = chat?.type === 'group' && chat?.slow_mode_seconds > 0 && !isChatAdmin
  const slowUntil = slowMode && slowLocal ? slowLocal : null
  const canMentionAll = chat?.type === 'group' && (isChatAdmin || ['owner', 'admin'].includes(user.role))

  // Сервер знает, когда участнику снова можно писать в медленном режиме (например, после перезагрузки страницы).
  const serverSlowUntil = details?.slow_until
  useEffect(() => {
    if (serverSlowUntil) setSlowLocal((v) => Math.max(v, Date.parse(serverSlowUntil)))
  }, [serverSlowUntil])

  const membersById = useMemo(() => Object.fromEntries((details?.members || []).map((m) => [m.id, m])), [details?.members])

  const loadDetails = useCallback(() => api.get(`/api/chats/${chatId}`).then(setDetails).catch(() => {}), [chatId, setDetails])

  const markRead = useCallback(
    (list) => {
      let lastId = null
      for (let k = list.length - 1; k >= 0; k--) if (typeof list[k].id === 'number') { lastId = list[k].id; break }
      if (lastId && !document.hidden) receipts.read(chatId, lastId)
    },
    [chatId, receipts],
  )

  // Первичная загрузка чата: из кэша — сразу, с сервера — только недостающее.
  useEffect(() => {
    let alive = true
    const cached = !jumpTo && getCachedChat(chatId)
    const openedAt = performance.now() // замер CHAT: до первого кадра с сообщениями
    setReplyTo(null)
    setEditing(null)
    setInfoOpen(false)
    setThreadOf(null)
    setSelected(null)
    setSlowLocal(0)
    setAttachFile(null)
    stickRef.current = true
    if (cached) {
      setAnchorId(cached.messages.at(-1)?.id)
      setMessages(cached.messages)
      setHasMore(cached.hasMore)
      setDetails(cached.details)
      setReadState(cached.readState || {})
      const myRead = cached.details?.members?.find((m) => m.id === user.id)?.last_read_id ?? Infinity
      setUnreadFrom(cached.prefetched ? cached.messages.find((m) => m.id > myRead && m.sender && m.sender.id !== user.id)?.id ?? null : null)
      syncRef.current = cached.since
      setLoading(false)
      measureFrom('CHAT', openedAt)
      markRead(cached.messages)
      api.get(`/api/chats/${chatId}`).then((info) => alive && setDetails(info)).catch(() => {})
      return () => {
        alive = false
      }
    }
    setLoading(true)
    setMessages([])
    setDetails(null)
    setReplyTo(null)
    setEditing(null)
    setInfoOpen(false)
    setThreadOf(null)
    setSelected(null)
    setSlowLocal(0)
    setAttachFile(null)
    stickRef.current = true
    const query = jumpTo ? { around_id: jumpTo, limit: 80 } : { limit: 50 }
    const loadPage = () => Promise.all([api.get(`/api/chats/${chatId}/messages`, query), api.get(`/api/chats/${chatId}`)])
    const pending = !jumpTo && pendingChat(chatId)
    const initial = pending ? pending.then(result => result || (alive && loadPage())) : loadPage()
    initial
      .then(result => {
        if (!alive) return
        const [page, info] = result
        setAnchorId(page.messages.at(-1)?.id)
        setMessages(page.messages)
        setHasMore(page.has_more)
        setInHistory(!!page.has_newer)
        setDetails(info)
        setReadState(Object.fromEntries(info.members.map((m) => [m.id, m.last_read_id])))
        syncRef.current = page.server_time
        const myRead = info.members.find((m) => m.id === user.id)?.last_read_id ?? 0
        setUnreadFrom(page.messages.find((m) => m.id > myRead && m.sender && m.sender.id !== user.id)?.id ?? null)
        if (jumpTo) {
          stickRef.current = false
          setHighlight(jumpTo)
          onJumpDone?.()
        }
        if (!page.has_newer) markRead(page.messages)
        measureFrom('CHAT', openedAt)
      })
      .catch((e) => {
        if (!alive) return
        toast(e.message, 'error')
        navigate('/', { replace: true })
      })
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId])

  // «Ответить лично»: пришли из группы с сообщением, на которое отвечаем.
  const privateReply = location.state?.privateReply
  useEffect(() => {
    if (loading || !privateReply) return
    setEditing(null)
    setReplyTo(privateReply)
    navigate(location.pathname + location.search, { replace: true, state: null })
  }, [loading, privateReply, navigate, location.pathname, location.search])

  const recent = useMemo(() => recentMessages(messages, 150), [messages])
  // Держим кэш чата актуальным (последние 150 сообщений).
  useEffect(() => {
    if (loading || !details || inHistory) return
    rememberChat(chatId, {
      messages: recent,
      hasMore: hasMore || messages.length > 150,
      details,
      readState,
      since: syncRef.current,
    })
  }, [chatId, loading, messages.length, recent, details, hasMore, readState, inHistory])

  // Изменения чата приходят из общего цикла синхронизации (/api/sync).
  const pinnedRef = useRef(null)
  useEffect(() => {
    pinnedRef.current = details?.pinned_message_id
  }, [details?.pinned_message_id])
  useEffect(() => {
    if (loading) return
    attachChat({
      id: chatId,
      getSince: () => syncRef.current,
      onUpdate: (upd) => {
        if (upd.gone) {
          toast(tr("Чат больше недоступен"), 'error')
          navigate('/', { replace: true })
          return
        }
        syncRef.current = upd.server_time
        setReadState(upd.read_state)
        setTyping(upd.typing)
        if (upd.messages.length) {
          setMessages((list) => mergeMessages(list, upd.messages))
          if (stickRef.current && !upd.next_after_id) markRead(upd.messages)
        }
        // Кто-то сменил аватар — обновляем участников, и все старые сообщения
        // сразу показывают новый (раньше — только после перезагрузки).
        if (upd.avatars) {
          setDetails((d) => {
            if (!d?.members?.some((m) => m.id in upd.avatars && upd.avatars[m.id] !== m.avatar)) return d
            return { ...d, members: d.members.map((m) => (m.id in upd.avatars ? { ...m, avatar: upd.avatars[m.id] } : m)) }
          })
        }
        if (upd.pinned_message_id !== pinnedRef.current) loadDetails()
      },
    })
    return () => detachChat(chatId)
  }, [chatId, loading, attachChat, detachChat, markRead, loadDetails, navigate, toast])

  // Часы для самоуничтожающихся сообщений.
  const expiry = useMemo(() => nextExpiry(messages, now), [messages, now])
  useEffect(() => {
    if (!Number.isFinite(expiry)) return
    const id = setTimeout(() => setNow(Date.now()), Math.min(2147483647, Math.max(1, expiry - Date.now())))
    return () => clearTimeout(id)
  }, [expiry, now])

  // ----- темы группы: -1 — все сообщения, 0 — «Общее», N — тема -----
  const topicsOn = !!chat?.topics_enabled
  const [topicSel, setTopicSel] = useState({ chatId: null, id: -1 })
  const topicId = topicsOn && topicSel.chatId === chatId ? topicSel.id : -1
  const pickTopic = (id) => setTopicSel({ chatId, id })
  const [topicData, setTopicData] = useState({ chatId: null, list: [] })
  const topics = useMemo(() => (topicsOn && topicData.chatId === chatId ? topicData.list : []), [topicsOn, topicData, chatId])
  const [topicEdit, setTopicEdit] = useState(null) // { topic } | { topic: null }
  const topicStamp = chat?.last_activity_at
  useEffect(() => {
    if (!topicsOn) return
    let alive = true
    api.get(`/api/chats/${chatId}/topics`).then((r) => alive && setTopicData({ chatId, list: r.topics })).catch(() => {})
    return () => {
      alive = false
    }
  }, [topicsOn, chatId, topicStamp])
  const topicsById = useMemo(() => Object.fromEntries(topics.map((t) => [t.id, t])), [topics])
  const activeTopic = topicId > 0 ? topicsById[topicId] : null

  // ----- секретный чат: согласование ключей и расшифровка на устройстве -----
  const isSecret = chat?.type === 'secret'
  useEffect(() => {
    if (!chat?.type || isSecret || selected) return
    const onTag = (e) => setSearch({ query: e.detail })
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== 'KeyF' || e.altKey || e.shiftKey || document.querySelector('[aria-modal=true]')) return
      e.preventDefault()
      if (search) document.querySelector('[role=search] input[type=search]')?.focus()
      else setSearch({})
    }
    window.addEventListener('bastion:hashtag', onTag)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('bastion:hashtag', onTag)
      window.removeEventListener('keydown', onKey)
    }
  }, [chat?.type, isSecret, selected, search])
  const [secret, setSecret] = useState({ state: 'none' })
  const [plain, setPlain] = useState({})
  const secretKeys = isSecret ? `${chat.secret?.init_key}|${chat.secret?.peer_key}` : ''
  useEffect(() => {
    if (!isSecret || !chat?.secret) return
    let alive = true
    // Берём ключи из живого списка чатов: когда собеседник подключится, sync сразу это принесёт.
    secretState(chat, user.id)
      .then(async (st) => {
        if (st.state === 'accept') {
          // Собеседник создал чат — подключаем ключ этого устройства.
          const updated = await api.post(`/api/chats/${chatId}/secret/accept`, { public_key: st.mine })
          if (alive) setDetails(updated)
          return
        }
        if (alive) setSecret(st)
      })
      .catch((e) => alive && setSecret({ state: 'error', message: e.message }))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSecret, secretKeys, chatId])

  useEffect(() => {
    if (secret.state !== 'ready') return
    const todo = messages.filter((m) => isCipher(m.text) && !(m.id in plain))
    if (!todo.length) return
    let alive = true
    Promise.all(
      todo.map((m) =>
        decryptFor(chatId, secret.peerKey, m.text)
          .then((t) => [m.id, t])
          .catch(() => [m.id, null]),
      ),
    ).then((pairs) => alive && setPlain((p) => ({ ...p, ...Object.fromEntries(pairs) })))
    return () => {
      alive = false
    }
  }, [messages, secret, chatId, plain])

  const shown = useMemo(() => {
    const base = messages.filter((m) => !m.expires_at || new Date(m.expires_at).getTime() > now)
    if (!isSecret) return base
    return base.map((m) => {
      if (!isCipher(m.text)) return m
      if (!(m.id in plain)) return { ...m, text: '🔒 …' }
      return { ...m, text: plain[m.id] ?? '⚠ Не удалось расшифровать на этом устройстве' }
    })
  }, [messages, now, isSecret, plain])
  // Неотправленные (нет сети) лежат в очереди и показываются в ленте с часиками.
  const outbox = useOutbox()
  const visible = useMemo(() => {
    const queuedHere = outbox.filter((i) => i.chatId === chatId).map((i) => i.message)
    const all = queuedHere.length ? [...shown, ...queuedHere] : shown
    if (!topicsOn || topicId < 0) return all
    return all.filter((m) => m.kind === 'system' || (topicId === 0 ? m.topic_id == null : m.topic_id === topicId))
  }, [shown, outbox, chatId, topicsOn, topicId])

  useEffect(() => {
    const sent = (e) => {
      const d = e.detail
      if (d.chatId !== chatId) return
      setMessages((list) => mergeMessages(list.filter((m) => m.id !== d.tempId), [{ ...d.saved, _key: d.tempId }]))
    }
    const failed = (e) => {
      const d = e.detail
      if (d.chatId !== chatId) return
      setMessages((list) => [...list, { ...d.message, pending: false, queued: false, failed: true, retryPayload: d.retry }])
      toast(d.error, 'error')
    }
    window.addEventListener('bastion:outbox-sent', sent)
    window.addEventListener('bastion:outbox-failed', failed)
    return () => {
      window.removeEventListener('bastion:outbox-sent', sent)
      window.removeEventListener('bastion:outbox-failed', failed)
    }
  }, [chatId, toast])

  const days = useMemo(() => buildTimeline(visible, dayKey, dayLabel, anchorId), [visible, anchorId])
  const virtual = visible.length > 120 && typeof IntersectionObserver !== 'undefined' && typeof ResizeObserver !== 'undefined'
  // Прокрутка: держимся низа, при подгрузке истории сохраняем позицию.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (anchorRef.current) {
      const { node, top, offset } = anchorRef.current
      anchorRef.current = null
      if (node?.isConnected) el.scrollTop += node.getBoundingClientRect().top - top
      else el.scrollTop = el.scrollHeight - offset
    } else if (stickRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [visible])

  useEffect(() => {
    if (!highlight) return
    const el = document.getElementById(`m-${highlight}`)
    el?.scrollIntoView({ block: 'center' })
    const t = setTimeout(() => setHighlight(null), 1700)
    return () => clearTimeout(t)
  }, [highlight, loading])

  const loadOlder = async () => {
    if (loading || olderRequest.current || loadingOlder || !hasMore) return
    const first = messages.find((m) => typeof m.id === 'number')
    if (!first) return
    const request = new AbortController()
    olderRequest.current = request
    setLoadingOlder(true)
    try {
      const page = await api.get(`/api/chats/${chatId}/messages`, { before_id: first.id, limit: 50 }, { signal: request.signal })
      const el = scrollRef.current
      if (request.signal.aborted || !el) return
      if (page.messages.length) {
        const node = el.querySelector('[data-message-row]') || el.querySelector('[data-history-row]')
        anchorRef.current = { node, top: node?.getBoundingClientRect().top, offset: el.scrollHeight - el.scrollTop }
      }
      setMessages((list) => mergeMessages(list, page.messages))
      setHasMore(page.has_more)
    } catch (error) {
      if (!request.signal.aborted) toast(error.message, 'error')
    } finally {
      if (olderRequest.current === request) {
        olderRequest.current = null
        setLoadingOlder(false)
      }
    }
  }

  useEffect(() => {
    const resume = () => {
      if (!loading && !inHistory && stickRef.current && !document.hidden) markRead(messages)
    }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [loading, inHistory, markRead, messages])

  const onScroll = () => {
    const el = scrollRef.current
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stickRef.current = bottom && !inHistory
    setAtBottom(bottom)
    if (bottom && !inHistory) markRead(messages)
    // История догружается заранее, за полтора экрана до верха: при быстром свайпе
    // палец не упирается в край и лента не «прыгает».
    if (el.scrollTop < Math.max(600, el.clientHeight * 1.5)) loadOlder()
  }

  const scrollToBottom = async () => {
    if (inHistory) {
      try {
        const page = await api.get(`/api/chats/${chatId}/messages`, { limit: 50 })
        stickRef.current = true
        olderRequest.current?.abort()
        setInHistory(false)
        setAnchorId(page.messages.at(-1)?.id)
        setMessages(page.messages)
        setHasMore(page.has_more)
        setHighlight(null)
        markRead(page.messages)
      } catch (e) {
        toast(e.message, 'error')
      }
      return
    }
    stickRef.current = true
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
    markRead(messages)
  }

  const jumpToMessage = useStable(async (id) => {
    try {
      let target = messages.find((m) => m.id === id)
      if (!target) {
        const page = await api.get(`/api/chats/${chatId}/messages`, { around_id: id, limit: 80 })
        target = page.messages.find((m) => m.id === id)
        if (!target || target.deleted) return toast(tr("Сообщение больше недоступно"))
        olderRequest.current?.abort()
        anchorRef.current = null
        setAnchorId(page.messages.at(-1)?.id)
        setMessages(page.messages)
        setHasMore(page.has_more)
        setInHistory(!!page.has_newer)
      }
      if (target.deleted) return toast(tr("Сообщение больше недоступно"))
      if (topicId >= 0 && (target.topic_id ?? 0) !== topicId) pickTopic(-1)
      stickRef.current = false
      setHighlight(id)
    } catch (e) {
      toast(e.message, 'error')
    }
  })

  // Переход к сообщению из поиска, когда чат уже открыт.
  useEffect(() => {
    if (loading || !jumpTo) return
    jumpToMessage(jumpTo)
    onJumpDone?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpTo, loading])

  // ----- действия -----
  const refreshScheduled = useCallback(
    () => api.get(`/api/chats/${chatId}/scheduled`).then((l) => setScheduledCount(l.length)).catch(() => {}),
    [chatId],
  )
  useEffect(() => {
    refreshScheduled()
  }, [refreshScheduled])

  const createPoll = async ({ question, options, multiple, anonymous, closes_at }) => {
    try {
      const saved = await api.post(`/api/chats/${chatId}/messages`, { text: question, topic_id: topicId > 0 ? topicId : undefined, poll: { options, multiple, anonymous, closes_at } })
      stickRef.current = true
      setMessages((list) => mergeMessages(list, [saved]))
      setPollOpen(false)
      return true
    } catch (e) {
      toast(e.message, 'error')
      return false
    }
  }

  const createChecklist = async ({ title, items, others_mark, others_add }) => {
    try {
      const saved = await api.post(`/api/chats/${chatId}/messages`, { text: title, topic_id: topicId > 0 ? topicId : undefined, checklist: { items, others_mark, others_add } })
      stickRef.current = true
      setMessages((list) => mergeMessages(list, [saved]))
      setChecklistOpen(false)
      return true
    } catch (e) {
      toast(e.message, 'error')
      return false
    }
  }

  const checklistAction = useCallback(async (msg, action, body) => {
    try {
      const updated = await api.post(`/api/messages/${msg.id}/checklist/${action}`, body)
      setMessages((list) => mergeMessages(list, [updated]))
    } catch (e) {
      toast(e.message, 'error')
    }
  }, [toast])

  const vote = useCallback(async (msg, options) => {
    try {
      const updated = await api.post(`/api/messages/${msg.id}/vote`, { options })
      setMessages((list) => mergeMessages(list, [updated]))
    } catch (e) {
      toast(e.message, 'error')
    }
  }, [toast])

  const closePoll = useCallback(async (msg) => {
    if (!window.confirm(tr("Завершить опрос? Голосовать больше будет нельзя."))) return
    try {
      const updated = await api.post(`/api/messages/${msg.id}/poll/close`)
      setMessages((list) => mergeMessages(list, [updated]))
    } catch (e) {
      toast(e.message, 'error')
    }
  }, [toast])

  const send = async ({ text, file, confidential, visa, scheduledAt, urgent, silent, dlpAck, media, retryContext }) => {
    if (file && file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      toast(tr("Файл больше {value0} МБ", { value0: MAX_UPLOAD_MB }), 'error')
      return
    }
    const plainText = text
    const clientId = retryContext?.clientId || newClientId()
    const reply = retryContext ? retryContext.reply : replyTo
    const sendTopic = retryContext ? retryContext.topic : (topicId > 0 ? topicId : undefined)
    const context = { clientId, reply, topic: sendTopic }
    if (isSecret) {
      if (secret.state !== 'ready' || file) return false
      text = await encryptFor(chatId, secret.peerKey, text)
    }
    if (scheduledAt) {
      try {
        let fileId = null
        if (file) fileId = (await uploadFile(await prepareChatMedia(file))).id
        await api.post(`/api/chats/${chatId}/messages`, {
          text,
          file_id: fileId,
          reply_to_id: reply?.id,
          quote: reply?._quote,
          topic_id: sendTopic,
          client_id: clientId,
          is_confidential: confidential,
          request_kind: visa?.kind,
          request_deadline: visa?.deadline ? visa.deadline.toISOString() : undefined,
          request_assignee_id: visa?.assignee?.id,
          scheduled_at: scheduledAt.toISOString(),
          urgent,
          silent,
          dlp_ack: dlpAck,
        })
        setReplyTo(null)
        toast(tr("Сообщение будет отправлено {value0}", { value0: scheduleLabel(scheduledAt.toISOString()) }))
        refreshScheduled()
        return true
      } catch (e) {
        toast(e.message, 'error')
        return false
      }
    }
    const tempId = `tmp-${clientId}`
    const optimistic = {
      id: tempId,
      client_id: clientId,
      chat_id: chatId,
      kind: 'text',
      pending: true,
      sender: { id: user.id, display_name: user.display_name, avatar: user.avatar },
      text: plainText || null,
      file: file ? { name: file.name, size: file.size, mime: 'application/x-uploading', url: '' } : null,
      reply_to: reply ? replyPreview(reply) : null,
      is_confidential: confidential,
      urgent,
      silent,
      created_at: new Date().toISOString(),
      reactions: [],
    }
    stickRef.current = true
    if (!retryContext) setReplyTo(null)
    const body = {
      text,
      reply_to_id: reply?.id,
      quote: reply?._quote,
      is_confidential: confidential,
      request_kind: visa?.kind,
      request_deadline: visa?.deadline ? visa.deadline.toISOString() : undefined,
      request_assignee_id: visa?.assignee?.id,
      urgent,
      silent,
      dlp_ack: dlpAck,
      media,
      client_id: clientId,
      topic_id: sendTopic,
    }
    // Без сети (или пока впереди есть неотправленные) текст встаёт в очередь и уйдёт сам.
    const queueable = !file && !isSecret && !confidential
    const toQueue = () =>
      enqueue({ key: clientId, chatId, tempId, body, message: { ...optimistic, topic_id: body.topic_id ?? null, pending: true, queued: true }, retry: { text: plainText, confidential, visa, urgent, silent, dlpAck, retryContext: context } })
    if (queueable && hasQueued(chatId)) {
      toQueue()
      flushOutbox()
      return
    }
    setMessages((list) => [...list, { ...optimistic, topic_id: body.topic_id ?? null }])
    try {
      let fileId = null
      if (file) {
        const setProgress = (p) => setMessages((list) => list.map((m) => (m.id === tempId ? { ...m, uploadProgress: p } : m)))
        setProgress(0)
        fileId = (await uploadFile(await prepareChatMedia(file), setProgress)).id
      }
      const saved = await api.post(`/api/chats/${chatId}/messages`, { ...body, file_id: fileId })
      if (slowMode) setSlowLocal(Date.now() + chat.slow_mode_seconds * 1000)
      if (isSecret) setPlain((p) => ({ ...p, [saved.id]: plainText }))
      setMessages((list) => mergeMessages(list.filter((m) => m.id !== tempId), [{ ...saved, _key: tempId }]))
      patchChat(chatId, {
        last_message: { id: saved.id, text: confidential ? '🔒 Конфиденциальное сообщение' : media === 'round' ? '⭕ Видеосообщение' : text || file?.name, sender_id: user.id, created_at: saved.created_at, is_read: false, kind: 'text' },
        last_activity_at: saved.created_at,
      })
    } catch (e) {
      if (queueable && !e.status) {
        setMessages((list) => list.filter((m) => m.id !== tempId))
        toQueue()
        toast(tr("Нет сети — сообщение отправится само, когда связь вернётся"))
        return
      }
      // Сообщение остаётся в ленте с кнопкой «Повторить» — текст не теряется.
      setMessages((list) => list.map((m) => (m.id === tempId ? { ...m, pending: false, failed: true, uploadProgress: undefined, retryPayload: { text: plainText, file, confidential, visa, urgent, silent, dlpAck, media, retryContext: context } } : m)))
      if (e.status === 429 && slowMode) loadDetails() // сервер скажет точное время следующего сообщения
      toast(e.message, 'error')
    }
  }

  // Стикер или GIF — отправляются сразу, без поля ввода.
  const sendQuick = async (payload, optimisticExtra, retryContext) => {
    const clientId = retryContext?.clientId || newClientId()
    const tempId = `tmp-${clientId}`
    const reply = retryContext ? retryContext.reply : replyTo
    const sendTopic = retryContext ? retryContext.topic : (topicId > 0 ? topicId : undefined)
    if (!retryContext) setReplyTo(null)
    stickRef.current = true
    setMessages((list) => [
      ...list,
      {
        id: tempId,
        client_id: clientId,
        topic_id: sendTopic ?? null,
        chat_id: chatId,
        kind: 'text',
        pending: true,
        sender: { id: user.id, display_name: user.display_name, avatar: user.avatar },
        text: null,
        file: null,
        reply_to: reply ? replyPreview(reply) : null,
        created_at: new Date().toISOString(),
        reactions: [],
        ...optimisticExtra,
      },
    ])
    try {
      const saved = await api.post(`/api/chats/${chatId}/messages`, { ...payload, client_id: clientId, topic_id: sendTopic, reply_to_id: reply?.id, quote: reply?._quote })
      if (slowMode) setSlowLocal(Date.now() + chat.slow_mode_seconds * 1000)
      setMessages((list) => mergeMessages(list.filter((m) => m.id !== tempId), [{ ...saved, _key: tempId }]))
      patchChat(chatId, {
        last_message: { id: saved.id, text: QUICK_PREVIEW[saved.kind] || (saved.kind === 'contact' ? `👤 ${saved.contact?.display_name || 'Контакт'}` : 'GIF'), sender_id: user.id, created_at: saved.created_at, is_read: false, kind: saved.kind },
        last_activity_at: saved.created_at,
      })
    } catch (e) {
      setMessages(list=>list.map(m=>m.id===tempId?{...m,pending:false,failed:true,retryPayload:{quick:true,payload,optimisticExtra,retryContext:{clientId,reply,topic:sendTopic}}}:m))
      toast(e.message, 'error')
    }
  }
  const sendSticker = (ref) => sendQuick({ sticker: ref }, { kind: 'sticker', sticker: ref, file: stickerFromCache(ref)?.file || null })
  const sendGif = (g) => (g?.klipy ? sendQuick({ gif: g.klipy }, { kind: 'gif', text: JSON.stringify(g.klipy) }) : sendQuick({ file_id: g.id }, { file: g }))
  const sendLocation = (loc) => sendQuick({ location: loc }, { kind: 'location', text: JSON.stringify(loc) })
  const sendContact = (person) => sendQuick({ contact_user_id: person.id }, { kind: 'contact', contact: person })

  const decide = useCallback(async (msg, decision, comment) => {
    try {
      const updated = await api.post(`/api/messages/${msg.id}/decision`, { decision, comment })
      setMessages((list) => mergeMessages(list, [updated]))
      refreshPending()
    } catch (e) {
      toast(e.message, 'error')
      throw e
    }
  }, [toast, refreshPending])

  // «Договорённости»: готово / перенести / в задачи / не договорённость — плашка обновляется сразу.
  const commitment = useCallback(async (msg, action, body) => {
    try {
      const { brief, res } = await commitmentAction(msg.commitment.id, action, body)
      setMessages((list) => list.map((m) => (m.id === msg.id ? { ...m, commitment: brief } : m)))
      if (action === 'task') toast(tr("Задача создана — она в разделе «Работа»"), 'success')
      else if (action === 'due') toast(tr("Срок перенесён, напомню заранее"), 'success')
      return res
    } catch (e) {
      toast(e.message, 'error')
      throw e
    }
  }, [toast])

  const markCommitment = useStable(async (msg, ownerId) => {
    try {
      const c = await api.post(`/api/messages/${msg.id}/commitment`, { owner_id: ownerId })
      const brief = { id: c.id, kind: c.kind, status: c.status, due_at: c.due_at, owner: c.owner && { id: c.owner.id, display_name: c.owner.display_name }, mine: c.mine, can_act: true }
      setMessages((list) => list.map((m) => (m.id === msg.id ? { ...m, commitment: brief } : m)))
      toast(c.due_at ? tr("Договорённость сохранена — напомню до срока") : tr("Договорённость сохранена — срок можно поставить на плашке"), 'success')
    } catch (e) {
      toast(e.message, 'error')
    }
  })

  const openRef = useStable((ref) => navigate(`/c/${ref.chat_id}?m=${ref.message_id}`))

  const retry = useStable((msg) => {
    if (!msg.retryPayload) return
    setMessages((list) => list.filter((m) => m.id !== msg.id))
    if (msg.retryPayload.quick) sendQuick(msg.retryPayload.payload,msg.retryPayload.optimisticExtra,msg.retryPayload.retryContext)
    else send(msg.retryPayload)
  })

  // ↑ в пустом поле — редактировать своё последнее сообщение (как в Telegram).
  const editLast = () => {
    const last = [...visible].reverse().find((m) => m.sender?.id === user.id && m.kind === 'text' && !m.deleted && typeof m.id === 'number' && m.text && !m.forwarded_from)
    if (last) {
      setReplyTo(null)
      setEditing(last)
    }
  }

  const saveEdit = async (msg, text) => {
    setEditing(null)
    try {
      const payload = isSecret ? await encryptFor(chatId, secret.peerKey, text) : text
      const updated = await api.patch(`/api/messages/${msg.id}`, { text: payload })
      if (isSecret) setPlain((p) => ({ ...p, [updated.id]: text }))
      setMessages((list) => mergeMessages(list, [updated]))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const pendingReactions = useRef(new Set())
  const react = useCallback(async (msg, emoji) => {
    if (typeof msg.id !== 'number' || pendingReactions.current.has(msg.id)) return
    pendingReactions.current.add(msg.id)
    const optimistic = toggleReaction(msg.reactions || [], emoji, user.id)
    setMessages((list) => list.map((m) => m.id === msg.id ? { ...m, reactions: optimistic } : m))
    try {
      const updated = await api.post(`/api/messages/${msg.id}/reactions`, { emoji })
      setMessages((list) => mergeMessages(list, [updated]))
    } catch (e) {
      // Синхронизация могла уже принести более свежую версию сообщения.
      setMessages((list) => list.map((m) => m.reactions === optimistic ? { ...m, reactions: msg.reactions } : m))
      toast(e.message, 'error')
    } finally {
      pendingReactions.current.delete(msg.id)
    }
  }, [toast, user.id])

  const remove = async (msg) => {
    if (!window.confirm(tr("Удалить сообщение у всех участников?"))) return
    try {
      await api.del(`/api/messages/${msg.id}`)
      setMessages((list) => list.map((m) => (m.id === msg.id ? { ...m, deleted: true, text: null, file: null, reactions: [] } : m)))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const pin = async (msg) => {
    try {
      setDetails(await api.post(`/api/chats/${chatId}/pin`, { message_id: msg ? msg.id : null }))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const openContext = useCallback((msg, point) => {
    if (msg.deleted || typeof msg.id !== 'number') return
    // Выделенный в сообщении текст — готовая цитата.
    let selection = ''
    const sel = window.getSelection?.()
    const el = document.getElementById(`m-${msg.id}`)
    if (sel && !sel.isCollapsed && el?.contains(sel.anchorNode) && el.contains(sel.focusNode)) selection = sel.toString().trim().slice(0, 600)
    setMenu({ msg, selection, ...point })
  }, [setMenu])

  // ----- новые действия меню -----
  const quoteReply = (msg, text) => {
    setEditing(null)
    setQuoting(null)
    setReplyTo({ ...msg, _quote: text })
  }
  const replyPrivately = async (msg) => {
    try {
      const dm = await api.post('/api/chats/direct', { user_id: msg.sender.id })
      upsertChat(dm)
      navigate(`/c/${dm.id}`, { state: { privateReply: { ...msg, _fromChat: chat.title } } })
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const saveToFavorites = async (msg) => {
    try {
      await api.post(`/api/messages/${msg.id}/save`)
      toast(tr("Сохранено в «Избранное»"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const copyLink = (msg) =>
    navigator.clipboard?.writeText(`${window.location.origin}/c/${chatId}?m=${msg.id}`).then(() => toast(tr("Ссылка на сообщение скопирована — откроется у участников чата")))
  const meetingFrom = (msg) => {
    const others = chat.type === 'direct' ? (chat.peer ? [chat.peer] : []) : (details?.members || []).filter((m) => m.id !== user.id).slice(0, 30)
    const text = msg.text || msg.file?.name || ''
    navigate('/calendar', {
      state: {
        eventDraft: {
          title: text.split('\n')[0].slice(0, 120) || `Встреча: ${chat.title}`,
          description: `${msg.sender?.display_name || ''} в «${chat.title}»:\n${text}`.slice(0, 4000),
          people: others,
        },
      },
    })
  }
  const markUnread = async (msg) => {
    try {
      const result = await receipts.unread(chatId, () => api.post(`/api/chats/${chatId}/unread`, { message_id: msg.id }))
      if (!result) return
      const count = messages.filter((m) => typeof m.id === 'number' && m.id >= msg.id && m.sender && m.sender.id !== user.id && !m.deleted).length
      patchChat(chatId, { unread_count: Math.max(1, count), last_read_id: result.last_read_id })
      navigate('/')
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const saveGif = async (msg) => {
    try {
      const r = await api.post('/api/gifs', { file_id: msg.file.id })
      setGifs(r.items)
      toast(tr("GIF сохранён — он в панели стикеров, вкладка GIF"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const favSticker = async (msg) => {
    try {
      const r = await api.post('/api/stickers/favorites', { ref: msg.sticker })
      toast(r.favorite ? tr("Стикер добавлен в избранные") : tr("Стикер убран из избранных"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const translate = async (msg, lang) => {
    setLangFor(null)
    try {
      localStorage.setItem('bastion.translate.lang', lang)
    } catch { /* приватный режим */ }
    const label = AI_LANGS.find(([c]) => c === lang)?.[1] || lang
    setTranslations((t) => ({ ...t, [msg.id]: { loading: true, label } }))
    try {
      const r = await api.post('/api/ai/translate', { message_id: msg.id, lang })
      setTranslations((t) => ({ ...t, [msg.id]: { text: r.text, label } }))
    } catch (e) {
      setTranslations((t) => ({ ...t, [msg.id]: { error: e.message, label } }))
    }
  }
  const closeTranslation = useCallback((msg) => setTranslations((t) => {
    const next = { ...t }
    delete next[msg.id]
    return next
  }), [])
  const openForeign = useCallback((reply) => navigate(`/c/${reply.chat_id}?m=${reply.id}`), [navigate])
  const call = async (video) => {
    try {
      await startCall(chatId, video)
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const openHistory = useCallback((msg) => setHistoryFor(msg.id), [])

  const openThread = useCallback((msg) => {
    setInfoOpen(false)
    setThreadOf(msg)
  }, [])

  // Выбор нескольких сообщений: переслать, скопировать или удалить пачкой.
  const toggleSelect = useCallback((msg) => {
    if (typeof msg.id !== 'number') return
    setSelected((cur) => {
      const next = new Set(cur || [])
      if (next.has(msg.id)) next.delete(msg.id)
      else next.add(msg.id)
      return next.size ? next : null
    })
  }, [])
  const selectedMsgs = selected ? messages.filter((m) => selected.has(m.id)) : []
  const canDeleteMsg = (m) => m.sender?.id === user.id || (isGroup && isChatAdmin) || ['owner', 'admin'].includes(user.role)
  const canForwardAll = selectedMsgs.length > 0 && selectedMsgs.every((m) => !m.is_confidential && m.kind !== 'system') && !isSecret
  const copySelected = () => {
    const out = selectedMsgs
      .filter((m) => m.text && !(m.is_confidential && m.sender?.id !== user.id))
      .map((m) => `${m.sender?.display_name || 'CompWork'}, ${timeHM(m.created_at)}:\n${m.text}`)
      .join('\n\n')
    if (!out) return toast(tr("В выбранных сообщениях нет текста"), 'error')
    navigator.clipboard?.writeText(out).then(() => toast(tr("Скопировано: {value0}", { value0: selectedMsgs.length })))
    setSelected(null)
  }
  const deleteSelected = async () => {
    const list = selectedMsgs.filter(canDeleteMsg)
    if (!list.length) return
    if (!window.confirm(tr("Удалить {value0} {value1} у всех участников?", { value0: list.length, value1: plural(list.length, 'сообщение', 'сообщения', 'сообщений') }))) return
    const done = []
    for (const m of list) {
      try {
        await api.del(`/api/messages/${m.id}`)
        done.push(m.id)
      } catch (e) {
        toast(e.message, 'error')
        break
      }
    }
    setMessages((cur) => cur.map((m) => (done.includes(m.id) ? { ...m, deleted: true, text: null, file: null, reactions: [] } : m)))
    setSelected(null)
  }

  useEffect(() => {
    if (!selected) return
    const onKey = (e) => e.key === 'Escape' && setSelected(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  const menuActions = (msg, selection) => {
    const mine = msg.sender?.id === user.id
    const isModerator = !isGroup || ['owner', 'admin'].includes(chat?.my_role)
    const open = !msg.is_confidential && !isSecret
    const canRead = !(msg.is_confidential && !mine)
    const special = ['round', 'location', 'contact', 'gif'].includes(msg.kind)
    const plainText = special ? null : msg.text
    const list = []
    if (chat?.can_post) list.push({ label: tr('Ответить'), icon: 'reply', run: () => { setEditing(null); setReplyTo(msg) } })
    if (isGroup && !mine && msg.sender && msg.sender.id !== user.id && open && !msg.bot_name)
      list.push({ label: tr('Ответить лично'), icon: 'user', run: () => replyPrivately(msg) })
    if (isGroup && open && msg.sender && !msg.bot_name)
      list.push({ label: tr('Сообщения автора'), icon: 'search', run: () => setSearch({ author: msg.sender }) })
    if (chat?.can_post && plainText && open && msg.kind !== 'poll')
      list.push({ label: selection ? 'Цитировать выделенное' : tr("Цитировать фрагмент"), icon: 'quote', run: () => (selection ? quoteReply(msg, selection) : setQuoting(msg)) })
    if (chat?.type === 'group') list.push({ label: msg.reply_count ? 'Открыть обсуждение' : 'Обсудить в ветке', icon: 'chat', run: () => openThread(msg) })
    if (plainText && (!secure || mine) && canRead)
      list.push({ label: tr('Копировать текст'), icon: 'copy', run: () => navigator.clipboard?.writeText(plainText).then(() => toast(tr("Текст скопирован"))) })
      if (canSpeak()) list.push({ label: tr('Прочитать вслух'), icon: 'speaker', run: () => speak(plainText) })
    const loc = msg.kind === 'location' ? parseLocation(msg.text) : null
    if (loc) list.push({ label: tr('Копировать координаты'), icon: 'copy', run: () => navigator.clipboard?.writeText(`${loc.lat}, ${loc.lon}`).then(() => toast(tr("Координаты скопированы"))) })
    if (!isSecret) list.push({ label: tr('Ссылка на сообщение'), icon: 'link', run: () => copyLink(msg) })
    if (mine && plainText && !msg.forwarded_from && msg.kind !== 'sticker') list.push({ label: tr('Изменить'), icon: 'edit', run: () => { setReplyTo(null); setEditing(msg) } })
    if (open) list.push({ label: tr('Переслать'), icon: 'forward', run: () => setForwarding(msg) })
    if (open && !chat?.is_saved) list.push({ label: tr('В Избранное'), icon: 'bookmark', run: () => saveToFavorites(msg) })
    if (workspace?.ai_enabled && plainText && open && msg.kind !== 'sticker') list.push({ label: tr('Перевести'), icon: 'globe', run: () => setLangFor(msg) })
    if (open && msg.kind !== 'poll') list.push({ label: tr('Напомнить'), icon: 'bell', run: () => setReminding(msg) })
    if (open && plainText && msg.kind === 'text' && !msg.commitment && !chat?.is_saved && chat?.type !== 'channel' && !msg.pending) {
      if (mine) list.push({ label: tr('Это моё обещание'), icon: 'flag', run: () => markCommitment(msg, user.id) })
      else {
        list.push({ label: tr('Это просьба ко мне'), icon: 'flag', run: () => markCommitment(msg, user.id) })
        if (msg.sender) list.push({ label: `Обещание: ${msg.sender.display_name.split(' ')[0]}`, icon: 'flag', run: () => markCommitment(msg, msg.sender.id) })
      }
    }
    if (open && (plainText || (msg.file && msg.kind !== 'round'))) list.push({ label: tr('Создать задачу'), icon: 'tasks', run: () => setTaskFrom(msg) })
    if (open && (plainText || (msg.file && msg.kind !== 'round')) && !chat?.is_saved) list.push({ label: tr('Создать встречу'), icon: 'calendar', run: () => meetingFrom(msg) })
    if (open && msg.file?.id && (msg.file.mime === 'image/gif' || (/^video\/(mp4|webm)$/.test(msg.file.mime) && msg.file.size <= 8 * 1024 * 1024)) && msg.kind !== 'sticker')
      list.push({ label: tr('Сохранить GIF'), icon: 'image', run: () => saveGif(msg) })
    if (msg.kind === 'sticker' && msg.sticker) list.push({ label: tr('Стикер в избранные'), icon: 'sticker', run: () => favSticker(msg) })
    if (isModerator)
      list.push(
        details?.pinned?.id === msg.id
          ? { label: tr('Открепить'), icon: 'pin', run: () => pin(null) }
          : { label: tr('Закрепить'), icon: 'pin', run: () => pin(msg) },
      )
    if (msg.edited_at && !isSecret) list.push({ label: tr('История правок'), icon: 'history', run: () => setHistoryFor(msg.id) })
    if (mine && (isGroup || msg.is_confidential)) list.push({ label: tr('Кто прочитал'), icon: 'eye', run: () => setViewsFor(msg.id) })
    if (!mine && !chat?.is_saved) list.push({ label: tr('Отметить непрочитанным'), icon: 'eyeOff', run: () => markUnread(msg) })
    if (!isSecret) list.push({ label: tr('Выбрать'), icon: 'check', run: () => setSelected(new Set([msg.id])) })
    if (mine || (isGroup && ['owner', 'admin'].includes(chat?.my_role)) || ['owner', 'admin'].includes(user.role))
      list.push({ label: tr('Удалить'), icon: 'trash', danger: true, run: () => remove(msg) })
    return list
  }

  const readCountFor = (m) => {
    if (!m.sender) return 0
    return Object.entries(readState).filter(([uid, rid]) => uid !== m.sender.id && rid >= m.id).length
  }

  const onDrop = (e) => {
    e.preventDefault()
    setDragOver(false)
    const f = e.dataTransfer.files?.[0]
    if (f && chat?.can_post) setAttachFile(f)
  }

  // Шапка и поле ввода парят над лентой: их высоту отдаём CSS-переменным
  // (без ререндера React), лента отступает на столько же. Если были внизу —
  // остаёмся внизу, когда поле ввода растёт (ответ, длинный текст).
  const hasChat = !!chat
  useLayoutEffect(() => {
    const pane = paneRef.current
    const top = topRef.current
    const bot = botRef.current
    if (!pane || !top || !bot || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const el = scrollRef.current
      const near = el && el.scrollHeight - el.scrollTop - el.clientHeight < 80
      pane.style.setProperty('--top-h', `${top.offsetHeight}px`)
      pane.style.setProperty('--bot-h', `${bot.offsetHeight}px`)
      if (near) el.scrollTop = el.scrollHeight
    })
    ro.observe(top)
    ro.observe(bot)
    return () => ro.disconnect()
  }, [chatId, hasChat])

  if (!chat) {
    return (
      <ChatSkeleton />
    )
  }

  const subtitle = typing.length ? (
    <span className="text-accent-ink">
      <TypingDots />
      {isGroup ? `${typing.map((n) => n.split(' ')[0]).join(', ')} ${typing.length > 1 ? 'печатают' : 'печатает'}` : tr("печатает")}
    </span>
  ) : chat.is_saved ? (
    'заметки и файлы для себя'
  ) : isChannel ? (
    `${chat.members_count} ${plural(chat.members_count, 'подписчик', 'подписчика', 'подписчиков')}`
  ) : isGroup ? (
    `${membersLabel(chat.members_count)}${chat.online_count > 1 ? `, ${chat.online_count} в сети` : ''}`
  ) : (
    <span className={chat.peer?.online ? 'text-ok' : ''}>
      {chat.peer?.away && <span className="text-muted">{tr("🌙 не работает до")} {timeHM(chat.peer.back_at)}{' · '}</span>}
      {chat.peer?.status_emoji ? `${chat.peer.status_emoji} ` : ''}
      {chat.peer?.status_text || lastSeen(chat.peer)}
    </span>
  )

  const unreadBelow = chat.unread_count

  return (
    <div className="flex-1 flex min-w-0 h-full chat-enter">
      <section
        ref={paneRef}
        className="flex-1 flex flex-col min-w-0 h-full relative isolate"
        onDragOver={(e) => { e.preventDefault(); if (chat.can_post) setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <ChatBackdrop wallpaper={user.wallpaper} image={user.wallpaper_image} className="-z-10" />
        {/* Шапка */}
        {selected && (
          <div className="absolute inset-x-0 top-0 z-20 h-14 sm:h-16 flex items-center gap-1 sm:gap-2 px-1.5 sm:px-3 bg-panel border-b border-line safe-top animate-fade" role="toolbar" aria-label={tr("Выбранные сообщения")}>
            <IconButton icon="x" label={tr("Отменить выбор")} onClick={() => setSelected(null)} />
            <p className="flex-1 font-bold">{tr("Выбрано:")} {selected.size}</p>
            <IconButton icon="copy" label={tr("Копировать выбранные")} onClick={copySelected} />
            {canForwardAll && <IconButton icon="forward" label={tr("Переслать выбранные")} onClick={() => setForwarding(selectedMsgs)} />}
            {selectedMsgs.some(canDeleteMsg) && <IconButton icon="trash" label={tr("Удалить выбранные")} onClick={deleteSelected} className="text-danger" />}
          </div>
        )}
        <div ref={topRef} className="cw-conversation-head absolute inset-x-0 top-0 z-10 glass border-b border-glass">
        <header className="h-14 sm:h-16 flex items-center gap-1 sm:gap-2 px-1.5 sm:px-3 safe-top">
          <IconButton icon="back" label={tr("Назад")} onClick={() => navigate('/')} className="md:hidden" />
          <button type="button" onClick={() => { setThreadOf(null); setInfoOpen((v) => !v) }} className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer rounded-xl px-1.5 py-1 hover:bg-hover/60">
            <Avatar src={chat.avatar} name={chat.title} id={chat.peer?.id || chat.id} size={42} online={chat.peer?.online} saved={chat.is_saved} group={isGroup} />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 font-bold truncate">
                {isSecret && <Icon name="lock" className="w-4 h-4 text-ok shrink-0" strokeWidth={2.4} />}
                {chat.title}
                {chat.ttl_seconds > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-seal bg-seal/12 rounded-full px-1.5 py-0.5">
                    <Icon name="timer" className="w-3 h-3" />{ttlShort(chat.ttl_seconds)}
                  </span>
                )}
              </span>
              <span className="block text-[13px] text-muted truncate">{subtitle}</span>
            </span>
          </button>
          {chat.type === 'direct' && !chat.is_saved && chat.peer && (
            <>
              <IconButton icon="phone" label={tr("Аудиозвонок")} onClick={() => call(false)} />
              <IconButton icon="video" label={tr("Видеозвонок")} onClick={() => call(true)} className="hidden sm:grid" />
            </>
          )}
          {workspace?.ai_enabled && !isSecret && <IconButton icon="sparkle" label={tr("ИИ-помощник")} onClick={() => setAiOpen(true)} className="text-accent-ink" />}
          {isGroup && <IconButton icon="chart" label={tr("Топ недели")} onClick={() => setSearch({ category: 'popular' })} className="hidden lg:grid" />}
          {!isSecret && <IconButton icon="search" label={tr("Поиск в чате")} onClick={() => setSearch({})} />}
          <IconButton icon="info" label={tr("Информация о чате")} active={infoOpen} onClick={() => { setThreadOf(null); setInfoOpen((v) => !v) }} />
        </header>

        {topicsOn && <TopicBar topics={topics} active={topicId} onPick={pickTopic} onCreate={() => setTopicEdit({ topic: null })} onEdit={(t) => setTopicEdit({ topic: t })} />}
        {search && !isSecret && (
          <ChatSearchBar key={search.query || search.author?.id || search.category} chatId={chatId} seed={search}
            members={details?.members || []} group={isGroup} saved={chat.is_saved} onClose={() => setSearch(null)} onJump={jumpToMessage} />
        )}
        {/* Закреплённое */}
        {details?.pinned && (
          <button type="button" onClick={() => jumpToMessage(details.pinned.id)} className="w-full flex items-center gap-3 px-4 py-2 border-t border-glass text-left cursor-pointer hover:bg-hover/40">
            <span className="w-0.5 self-stretch rounded bg-accent" />
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-bold text-accent-ink">{tr("Закреплённое сообщение")}</span>
              <span className="block text-[13px] text-muted truncate">{details.pinned.text}</span>
            </span>
            <Icon name="pin" className="w-4 h-4 text-muted rotate-45" />
          </button>
        )}
        </div>

        {/* Лента */}
        <div ref={scrollRef} style={{ overflowAnchor: virtual ? 'none' : undefined }} onScroll={onScroll} className="flex-1 overflow-y-auto overflow-x-hidden chat-scroll" role="log" aria-live="polite">
          {loading ? (
            <ChatSkeleton />
          ) : (
            <div className="max-w-3xl mx-auto">
              {/* Индикатор не занимает места: иначе лента сдвигается на его высоту дважды — при показе и при скрытии. */}
              {loadingOlder && <div className="relative h-0"><div className="absolute inset-x-0 top-0 grid place-items-center"><Spinner className="w-5 h-5" /></div></div>}
              {visible.length === 0 && (
                <div className="mt-[18vh] mx-auto w-fit max-w-xs text-center px-6 py-5 rounded-2xl bg-black/25 dark:bg-white/8 text-white backdrop-blur-sm">
                  <Icon name={chat.is_saved ? 'bookmark' : 'lock'} className="w-8 h-8 mx-auto mb-2 opacity-90" />
                  <p className="font-bold">{chat.is_saved ? tr("Избранное") : tr("Начните переписку")}</p>
                  <p className="text-sm opacity-85 mt-1">
                    {chat.is_saved ? tr("Пересылайте сюда важное и храните заметки.") : tr("Сообщения хранятся в зашифрованном виде на сервере вашей компании.")}
                  </p>
                </div>
              )}
              {days.map((day) => (
                <section key={day.key} aria-label={day.label}>
                  <div className="cw-date sticky chat-day z-[5] flex justify-center my-2 pointer-events-none">
                    <span className="px-3 py-1 rounded-full text-[12.5px] font-semibold glass-chip">{day.label}</span>
                  </div>
                  {day.blocks.map(block => (
                    <HistoryBlock
                      key={block.key}
                      root={scrollRef}
                      virtual={virtual}
                      initial={block.items.at(-1).i >= visible.length - 32}
                      count={block.items.length}
                      pinned={highlight != null && block.items.some(({ m }) => m.id === highlight)}
                    >
                      {() => block.items.map(({ m, i }) => {
                        const prev = visible[i - 1]
                        const next = visible[i + 1]
                        const newDay = !prev || !isSameDay(prev.created_at, m.created_at)
                        const sameAuthorPrev = prev && !newDay && prev.kind !== 'system' && prev.sender?.id === m.sender?.id
                        const sameAuthorNext = next && next.kind !== 'system' && next.sender?.id === m.sender?.id && isSameDay(next.created_at, m.created_at)
                        const firstUnread = unreadFrom !== null && m.id === unreadFrom
                        return (
                          <div key={m._key || m.id} data-message-row="">
                            {firstUnread && (
                              <div className="cw-unread my-3 flex items-center gap-3 px-4" role="separator">
                                <span className="flex-1 h-px bg-gradient-to-r from-transparent to-accent/50" />
                                <span className="px-3 py-1 rounded-full text-[12.5px] font-bold text-accent-ink glass-chip">{tr("Непрочитанные сообщения")}</span>
                                <span className="flex-1 h-px bg-gradient-to-l from-transparent to-accent/50" />
                              </div>
                            )}
                            {topicsOn && topicId < 0 && m.topic_id && topicsById[m.topic_id] && m.kind !== 'system' && (!prev || prev.topic_id !== m.topic_id || newDay) && (
                              <button type="button" onClick={() => pickTopic(m.topic_id)} className={`flex ${m.sender?.id === user.id ? 'ml-auto' : 'ml-11'} w-fit mt-1.5 mb-0.5 px-2 py-0.5 rounded-full glass-chip text-[11.5px] font-semibold cursor-pointer`}>
                                {topicsById[m.topic_id].emoji} {topicsById[m.topic_id].title}
                              </button>
                            )}
                            <MessageBubble
                              msg={m}
                              mine={m.sender?.id === user.id && !isChannel}
                              isGroup={isGroup}
                              isChannel={isChannel}
                              meUsername={user.username}
                              onVote={vote}
                              onClosePoll={closePoll}
                              onChecklist={checklistAction}
                              onCommitment={isSecret ? undefined : commitment}
                              onRetry={retry}
                              onOpenRef={openRef}
                              showAuthor={!sameAuthorPrev}
                              showAvatar={!sameAuthorNext}
                              readCount={readCountFor(m)}
                              members={membersById}
                              secure={secure}
                              highlighted={highlight === m.id}
                              onContext={openContext}
                              onReact={react}
                              onJump={jumpToMessage}
                              onReply={setReplyTo}
                              onDecide={decide}
                              onOpenThread={chat.type === 'group' ? openThread : undefined}
                              onHistory={isSecret ? undefined : openHistory}
                              translation={translations[m.id]}
                              onCloseTranslation={closeTranslation}
                              onOpenForeign={openForeign}
                              selectMode={!!selected}
                              selected={!!selected?.has(m.id)}
                              onSelect={toggleSelect}
                            />
                          </div>
                        )
                      })}
                    </HistoryBlock>
                  ))}
                </section>
              ))}
            </div>
          )}
        </div>

        {(!atBottom || inHistory) && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute right-4 chat-fab w-11 h-11 rounded-full glass-strong grid place-items-center text-muted hover:text-fg z-10 cursor-pointer animate-pop"
            aria-label={inHistory ? tr("К последним сообщениям") : tr("Вниз")}
            title={inHistory ? tr("К последним сообщениям") : tr("Вниз")}
          >
            <Icon name="back" className="w-5 h-5 -rotate-90" />
            {unreadBelow > 0 && (
              <span className="absolute -top-2 left-1/2 -translate-x-1/2 min-w-5 h-5 px-1.5 rounded-full bg-accent text-accent-fg text-[11px] font-bold grid place-items-center glow-accent">{unreadBelow}</span>
            )}
          </button>
        )}

        <div ref={botRef} className="absolute inset-x-0 bottom-0 z-10">
        {(scheduledCount > 0 || (isChannel && chat.can_post)) && (
          <div className="relative flex justify-center -mb-1 pt-1">
            <button
              type="button"
              onClick={() => setScheduledOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full glass-chip !text-accent-ink text-[13px] font-semibold cursor-pointer"
            >
              <Icon name="timer" className="w-4 h-4" />
              {isChannel ? tr("План публикаций") : tr("Отложенные")}: {scheduledCount}
            </button>
          </div>
        )}
        {activeTopic?.closed && !isChatAdmin ? (
          <p className="px-4 py-3 text-center text-[13px] text-muted glass border-t border-glass safe-bottom">
            <Icon name="lock" className="w-4 h-4 inline -mt-0.5" /> {tr("Тема «")}{activeTopic.title}{tr("» закрыта — писать в неё могут администраторы")}
          </p>
        ) : (
        <Composer
          topicLabel={activeTopic ? `${activeTopic.emoji} ${activeTopic.title}` : topicsOn && topicId === 0 ? '💬 Общее' : null}
          chatId={chatId}
          onPoll={() => setPollOpen(true)}
          onChecklist={() => setChecklistOpen(true)}
          onEditLast={editLast}
          peerAway={chat.type === 'direct' && chat.peer?.away ? { name: chat.peer.display_name.split(' ')[0], back: timeHM(chat.peer.back_at), at: chat.peer.back_at } : null}
          members={details?.members || []}
          meId={user.id}
          onError={(m) => toast(m, 'error')}
          replyTo={replyTo}
          editing={editing}
          onCancel={() => { setReplyTo(null); setEditing(null) }}
          onSend={send}
          onSticker={isSecret ? undefined : sendSticker}
          onGif={isSecret ? undefined : sendGif}
          onLocation={isSecret ? undefined : sendLocation}
          onContact={isSecret ? undefined : sendContact}
          serverDraft={summary?.draft}
          serverDraftAt={summary?.draft_at}
          insert={insert}
          onEdit={saveEdit}
          onTyping={() => api.post(`/api/chats/${chatId}/typing`).catch(() => {})}
          attachFile={attachFile}
          setAttachFile={setAttachFile}
          allowVisa={!chat.is_saved && !isSecret}
          secret={isSecret}
          isGroup={isGroup}
          canMentionAll={canMentionAll}
          slowUntil={slowUntil}
          disabledReason={isSecret && secret.state !== 'ready' ? SECRET_HINT[secret.state] || 'Согласуем ключи шифрования…' : chat.can_post ? null : isChannel ? 'Вы подписаны на канал — публикуют администраторы' : 'Писать в этой группе могут только администраторы'}
        />
        )}
        </div>

        {dragOver && (
          <div className="absolute inset-3 z-20 rounded-2xl border-2 border-dashed border-accent bg-accent-soft backdrop-blur-sm grid place-items-center pointer-events-none">
            <p className="font-bold text-accent-ink flex items-center gap-2"><Icon name="clip" /> {tr("Отпустите, чтобы прикрепить файл")}</p>
          </div>
        )}
      </section>

      <TopicModal
        open={!!topicEdit}
        chatId={chatId}
        topic={topicEdit?.topic || null}
        isAdmin={isChatAdmin}
        onClose={() => setTopicEdit(null)}
        onSaved={(r) => {
          setTopicData({ chatId, list: r.topics })
          if (r.id) pickTopic(r.id)
          else if (topicId > 0 && !r.topics.some((t) => t.id === topicId)) pickTopic(-1)
        }}
        onError={(m) => toast(m, 'error')}
      />
      <ChecklistModal open={checklistOpen} onClose={() => setChecklistOpen(false)} onCreate={createChecklist} />
      <PollModal open={pollOpen} onClose={() => setPollOpen(false)} onCreate={createPoll} />
      <RemindModal message={reminding} onClose={() => setReminding(null)} toast={toast} />
      {taskFrom && (
        <Suspense fallback={null}>
        <TaskForm
          open
          onClose={() => setTaskFrom(null)}
          initial={{
            title: (taskFrom.text || taskFrom.file?.name || '').split('\n')[0].slice(0, 120),
            source_message_id: taskFrom.id,
            project_chat_id: chat?.type === 'group' ? chatId : null,
            // В личном чате своё сообщение — это просьба собеседнику, чужое — задача себе.
            responsible: chat?.type === 'direct' && taskFrom.sender?.id === user.id && chat.peer ? chat.peer : undefined,
            sourceLabel: `Из сообщения ${taskFrom.sender?.display_name || ''} в «${chat?.title || chat?.peer?.display_name || 'чате'}»`,
          }}
        />
        </Suspense>
      )}
      <ScheduledModal open={scheduledOpen} chatId={chatId} onClose={() => setScheduledOpen(false)} onChanged={refreshScheduled} toast={toast} />

      {infoOpen && details && (
        <Suspense fallback={null}>
        <ChatInfo
          chat={chat}
          details={details}
          onClose={() => setInfoOpen(false)}
          onChanged={(d) => { setDetails((prev) => ({ ...prev, ...d })); refreshChats() }}
          onJump={(id) => { setInfoOpen(false); jumpToMessage(id) }}
        />
        </Suspense>
      )}

      {threadOf && !infoOpen && (
        <ThreadPanel
          root={threadOf}
          chatMessages={messages}
          meId={user.id}
          meUsername={user.username}
          isGroup={isGroup}
          canPost={!!chat.can_post}
          members={membersById}
          toast={toast}
          bubbleProps={{ onContext: openContext, onReact: react, onDecide: decide, onVote: vote, onClosePoll: closePoll, onChecklist: checklistAction, onRetry: retry, onOpenRef: openRef }}
          onClose={() => setThreadOf(null)}
          onJump={(id) => { if (window.matchMedia('(max-width: 767px)').matches) setThreadOf(null); jumpToMessage(id) }}
          onSent={(saved) => {
            setMessages((list) => mergeMessages(list, [saved]))
            if (slowMode) setSlowLocal(Date.now() + chat.slow_mode_seconds * 1000)
          }}
        />
      )}

      {menu && <ContextMenu state={menu} actions={menuActions(menu.msg, menu.selection)} onReact={(e) => react(menu.msg, e)} onClose={() => setMenu(null)} />}
      <ViewsModal messageId={viewsFor} onClose={() => setViewsFor(null)} />
      <HistoryModal messageId={historyFor} onClose={() => setHistoryFor(null)} />
      <QuoteModal message={quoting} onClose={() => setQuoting(null)} onQuote={quoteReply} />
      <LangPicker open={!!langFor} onClose={() => setLangFor(null)} onPick={(lang) => translate(langFor, lang)} />
      {aiOpen && <AiModal open chat={chat} onClose={() => setAiOpen(false)} toast={toast} onInsert={(text) => setInsert({ text, n: Date.now() })} />}
      <ForwardModal
        message={forwarding}
        onClose={() => setForwarding(null)}
        onDone={(target, count) => {
          setForwarding(null)
          setSelected(null)
          toast(count > 1 ? tr("Переслано {value0} {value1}: {value2}", { value0: count, value1: plural(count, 'сообщение', 'сообщения', 'сообщений'), value2: target.title }) : tr("Переслано: {value0}", { value0: target.title }))
          refreshChats()
        }}
      />
    </div>
  )
}

export default ChatView
