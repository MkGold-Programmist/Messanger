import { reconcileChats, retain } from '../lib/syncState.js'
import { createReadReceipts, confirmedReadPatch } from '../lib/readReceipts.js'
import { tr } from '../lib/i18n.js'
/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, absoluteUrl } from '../lib/api'
import { focusActive } from '../lib/studio'
import { chatPages } from '../lib/chatPages.js'
import { prefetchMany } from '../lib/chatCache'
import { startOutbox } from '../lib/outbox'
import { currentSubscription, playMessageSound, refreshPushSubscription, registerServiceWorker } from '../lib/push'
import { Avatar } from '../components/ui/kit'
import { useApp } from './AppContext'

const ChatsContext = createContext(null)

// Интервалы опроса: открыт чат — чаще, вкладка в фоне — реже (там работают push).
const LONG_POLL_S = 20
const HIDDEN_MS = 15000
const RETRY_MS = 3000

/*
  Один цикл синхронизации на всё приложение: /api/sync возвращает список чатов,
  входящие визы и изменения открытого чата. Раньше это были три разных опроса.
*/
export const ChatsProvider = ({ children }) => {
  const { user, workspace, refreshMe, setUser } = useApp()
  const navigate = useNavigate()
  const [chats, setChats] = useState([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState([])
  const [incomingCall, setIncomingCall] = useState(null)
  const [banner, setBanner] = useState(null)

  const lastSeenIds = useRef(new Map())
  const notified = useRef(new Set())
  const firstLoad = useRef(true)
  const active = useRef(null) // { id, getSince, onUpdate }
  const timer = useRef(null)
  const controller = useRef(null)
  const tickRef = useRef(null)
  const version = useRef(null)
  const prefetched = useRef(false)
  const [online, setOnline] = useState(true)
  const pushActive = useRef(false)
  const bannerTimer = useRef(null)

  const showBanner = useCallback((b) => {
    setBanner(b)
    clearTimeout(bannerTimer.current)
    bannerTimer.current = setTimeout(() => setBanner(null), 5000)
  }, [])

  // Новое входящее сообщение: на экране — карточка и звук, в фоне — системное уведомление.
  const announce = useCallback(
    async ({ messageId, chatId, title, body, avatar, avatarId, muted }) => {
      if (messageId && notified.current.has(messageId)) return
      if (messageId) notified.current.add(messageId)
      const looking = document.visibilityState === 'visible' && active.current?.id === chatId
      if (looking || muted || (document.visibilityState === 'visible' && focusActive())) return
      if (document.visibilityState === 'visible') {
        playMessageSound()
        showBanner({ chatId, title, body, avatar, avatarId })
        return
      }
      // Вкладка в фоне: если подписка на push есть — уведомление придёт с сервера.
      if (pushActive.current || !('Notification' in window) || Notification.permission !== 'granted') return
      const reg = await registerServiceWorker()
      reg?.showNotification(title, { body, tag: chatId, renotify: true, icon: absoluteUrl(avatar) || '/icons/icon-192.png', badge: '/icons/badge-72.png', data: { url: `/c/${chatId}` } })
    },
    [showBanner],
  )

  const detectNew = useCallback(
    (list) => {
      const prev = lastSeenIds.current
      for (const chat of list) {
        const last = chat.last_message
        if (!firstLoad.current && last && last.id !== prev.get(chat.id) && last.sender_id && last.sender_id !== user?.id && last.kind !== 'system') {
          const author = [last.sender_name, last.sender_username && '@' + last.sender_username].filter(Boolean).join(' · ')
          const direct = ['direct', 'secret'].includes(chat.type)
          const body = (!direct && author ? `${author}: ` : '') + (last.text || '').replace(/\*\*|~~|```|`/g, '')
          announce({ messageId: last.id, chatId: chat.id, title: direct && author ? author : chat.title, body: workspace?.push_previews === false ? tr("Новое сообщение") : body, avatar: last.sender_avatar, avatarId: last.sender_id, muted: chat.is_muted })
        }
        if (last) prev.set(chat.id, last.id)
      }
      firstLoad.current = false
    },
    [user?.id, workspace?.push_previews, announce],
  )

  // Long-poll: сервер отвечает, как только что-то изменилось (или через 20 с).
  // Новый вызов отменяет предыдущий запрос — например, при открытии другого чата.
  const tick = useCallback(async () => {
    clearTimeout(timer.current)
    controller.current?.abort()
    const ctrl = new AbortController()
    controller.current = ctrl
    const current = active.current
    const visible = document.visibilityState === 'visible'
    const query = {}
    if (current) Object.assign(query, { chat_id: current.id, since: current.getSince() })
    if (visible && version.current) Object.assign(query, { known: version.current, wait: LONG_POLL_S })
    let delay = visible ? 120 : HIDDEN_MS
    try {
      const data = await api.get('/api/sync', query, { signal: ctrl.signal })
      if (ctrl.signal.aborted || !data) return
      if (data.language) setUser(current => current && current.language !== data.language ? { ...current, language: data.language } : current)
      version.current = data.version
      if (!prefetched.current) {
        // Первый ответ: заранее подгружаем самые свежие чаты — открываться они будут мгновенно.
        prefetched.current = true
        prefetchMany(data.chats.filter((c) => !c.is_archived).slice(0, 6).map((c) => c.id))
      }
      setChats(previous => reconcileChats(previous, data.chats))
      setPending(previous => retain(previous, data.pending))
      setIncomingCall(previous => retain(previous, data.call || null))
      detectNew(data.chats)
      if (current && data.chat && active.current === current) {
        const next = params => api.get(`/api/chats/${current.id}/updates`, params, { signal: ctrl.signal })
        for await (const page of chatPages(data.chat, query.since, next, ctrl.signal)) {
          if (ctrl.signal.aborted || active.current !== current) break
          current.onUpdate(page)
        }
      }
      setOnline(true)
    } catch (e) {
      if (ctrl.signal.aborted || e.name === 'AbortError') return // запрос заменён более свежим
      if (e.status === 403 && e.data?.code === 'setup_2fa') await refreshMe().catch(() => {})
      version.current = null
      delay = RETRY_MS
      if (e.status === 0) setOnline(false)
    } finally {
      // Отменённый запрос не считается загрузкой: иначе «Пока вас не было» и другие
      // проверки при старте видели пустой список чатов и выключались.
      if (!ctrl.signal.aborted) setLoading(false)
    }
    if (controller.current === ctrl) timer.current = setTimeout(() => tickRef.current?.(), delay)
  }, [detectNew, refreshMe, setUser])

  useEffect(() => {
    tickRef.current = tick
  }, [tick])

  useEffect(() => {
    startOutbox()
  }, [])

  useEffect(() => {
    tick()
    let wakeTimer
    const wake = () => {
      clearTimeout(wakeTimer)
      if (document.visibilityState === 'visible') {
        wakeTimer = setTimeout(() => {
          version.current = null
          tick()
        }, 80)
      }
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    const onNet = (e) => setOnline(e.detail)
    const onOffline = () => setOnline(false)
    window.addEventListener('bastion:net', onNet)
    window.addEventListener('offline', onOffline)
    return () => {
      clearTimeout(wakeTimer)
      clearTimeout(timer.current)
      controller.current?.abort()
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('bastion:net', onNet)
      window.removeEventListener('offline', onOffline)
    }
  }, [tick])

  // Service worker: push при открытом приложении и клик по системному уведомлению.
  useEffect(() => {
    registerServiceWorker().then(async () => {
      await refreshPushSubscription()
      pushActive.current = Boolean(await currentSubscription().catch(() => null))
    })
    if (!('serviceWorker' in navigator)) return
    const onMessage = (e) => {
      const { type, data, url } = e.data || {}
      if (type === 'bastion:navigate' && url) navigate(url)
      if (type === 'bastion:push' && data?.chat_id) {
        announce({ messageId: data.message_id, chatId: data.chat_id, title: data.title, body: data.body, avatar: data.avatar })
        tick()
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [navigate, announce, tick])

  const attachChat = useCallback(
    (handle) => {
      version.current = null
      active.current = handle
      tick()
    },
    [tick],
  )
  const detachChat = useCallback((id) => {
    if (active.current?.id === id) active.current = null
  }, [])

  const patchChat = useCallback((id, patch) => {
    setChats((list) => list.map((c) => (c.id === id ? { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } : c)))
  }, [])

  const receipts = useMemo(() => createReadReceipts(
    (id, message_id) => api.post(`/api/chats/${id}/read`, { message_id }),
    (id, confirmed) => patchChat(id, chat => confirmedReadPatch(chat, confirmed)),
  ), [patchChat])
  useEffect(() => () => receipts.reset(), [receipts, user?.id])

  const markChatsRead = useCallback((ids) => {
    const read = new Set(ids)
    setChats((list) => list.map((c) => read.has(c.id) ? { ...c, unread_count: 0, mentions: 0 } : c))
  }, [])

  const upsertChat = useCallback((chat) => {
    setChats((list) => (list.some((c) => c.id === chat.id) ? list.map((c) => (c.id === chat.id ? { ...c, ...chat } : c)) : [chat, ...list]))
  }, [])

  const removeChat = useCallback((id) => setChats((list) => list.filter((c) => c.id !== id)), [])

  const setPushActive = useCallback((v) => {
    pushActive.current = v
  }, [])

  const unreadTotal = useMemo(() => chats.reduce((sum, c) => sum + (c.is_muted || c.is_archived ? 0 : c.unread_count), 0), [chats])

  useEffect(() => {
    document.title = unreadTotal ? `(${unreadTotal}) CompWork` : 'CompWork'
    if ('setAppBadge' in navigator) (unreadTotal ? navigator.setAppBadge(unreadTotal) : navigator.clearAppBadge?.())?.catch?.(() => {})
  }, [unreadTotal])

  const value = useMemo(
    () => ({ chats, loading, refresh: tick, refreshPending: tick, patchChat, receipts, markChatsRead, upsertChat, removeChat, unreadTotal, attachChat, detachChat, pending, setPushActive, incomingCall }),
    [chats, loading, tick, patchChat, receipts, markChatsRead, upsertChat, removeChat, unreadTotal, attachChat, detachChat, pending, setPushActive, incomingCall],
  )
  return (
    <ChatsContext.Provider value={value}>
      {children}
      {!online && (
        <div className="fixed z-[96] top-0 inset-x-0 flex justify-center pointer-events-none safe-top" role="status">
          <span className="mt-2 inline-flex items-center gap-2 h-8 px-3.5 rounded-full bg-fg text-panel text-[13px] font-semibold shadow-[var(--shadow)]">
            <span className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
            {tr("Нет соединения — переподключаемся…")}
          </span>
        </div>
      )}
      {banner && (
        <button
          type="button"
          onClick={() => {
            setBanner(null)
            navigate(`/c/${banner.chatId}`)
          }}
          className="fixed z-[95] top-[calc(0.75rem+env(safe-area-inset-top,0px))] right-3 left-3 sm:left-auto sm:w-[360px] flex items-center gap-3 p-3 rounded-2xl bg-panel border border-line shadow-[var(--shadow)] text-left animate-pop cursor-pointer"
        >
          <Avatar src={absoluteUrl(banner.avatar)} name={banner.title} id={banner.avatarId} size={42} />
          <span className="flex-1 min-w-0">
            <span className="block font-semibold truncate">{banner.title}</span>
            <span className="block text-[13.5px] text-muted line-clamp-2">{banner.body}</span>
          </span>
        </button>
      )}
    </ChatsContext.Provider>
  )
}

export const useChats = () => useContext(ChatsContext)
