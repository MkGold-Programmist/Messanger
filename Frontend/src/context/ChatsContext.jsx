/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, absoluteUrl } from '../lib/api'
import { currentSubscription, playMessageSound, refreshPushSubscription, registerServiceWorker } from '../lib/push'
import { Avatar } from '../components/ui/kit'
import { useApp } from './AppContext'

const ChatsContext = createContext(null)

// Интервалы опроса: открыт чат — чаще, вкладка в фоне — реже (там работают push).
const FAST_MS = 2500
const IDLE_MS = 5000
const HIDDEN_MS = 15000

/*
  Один цикл синхронизации на всё приложение: /api/sync возвращает список чатов,
  входящие визы и изменения открытого чата. Раньше это были три разных опроса.
*/
export const ChatsProvider = ({ children }) => {
  const { user } = useApp()
  const navigate = useNavigate()
  const [chats, setChats] = useState([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState([])
  const [banner, setBanner] = useState(null)

  const lastSeenIds = useRef(new Map())
  const notified = useRef(new Set())
  const firstLoad = useRef(true)
  const active = useRef(null) // { id, getSince, onUpdate }
  const timer = useRef(null)
  const inflight = useRef(false)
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
      if (looking || muted) return
      if (document.visibilityState === 'visible') {
        playMessageSound()
        showBanner({ chatId, title, body, avatar, avatarId })
        return
      }
      // Вкладка в фоне: если подписка на push есть — уведомление придёт с сервера.
      if (pushActive.current || !('Notification' in window) || Notification.permission !== 'granted') return
      const reg = await registerServiceWorker()
      reg?.showNotification(title, { body, tag: chatId, renotify: true, icon: '/icons/icon-192.png', badge: '/icons/badge-72.png', data: { url: `/c/${chatId}` } })
    },
    [showBanner],
  )

  const detectNew = useCallback(
    (list) => {
      const prev = lastSeenIds.current
      for (const chat of list) {
        const last = chat.last_message
        if (!firstLoad.current && last && last.id !== prev.get(chat.id) && last.sender_id && last.sender_id !== user?.id && last.kind !== 'system') {
          const body = (chat.type !== 'direct' && last.sender_name ? `${last.sender_name.split(' ')[0]}: ` : '') + (last.text || '').replace(/\*\*|~~|```|`/g, '')
          announce({ messageId: last.id, chatId: chat.id, title: chat.title, body, avatar: chat.avatar, avatarId: chat.peer?.id || chat.id, muted: chat.is_muted })
        }
        if (last) prev.set(chat.id, last.id)
      }
      firstLoad.current = false
    },
    [user?.id, announce],
  )

  const tick = useCallback(async () => {
    clearTimeout(timer.current)
    if (inflight.current) return
    inflight.current = true
    const current = active.current
    try {
      const query = current ? { chat_id: current.id, since: current.getSince() } : undefined
      const data = await api.get('/api/sync', query)
      setChats(data.chats)
      setPending(data.pending)
      detectNew(data.chats)
      if (current && data.chat && active.current === current) current.onUpdate(data.chat)
    } catch {
      /* сеть — повторим на следующем тике */
    } finally {
      inflight.current = false
      setLoading(false)
      const delay = document.visibilityState !== 'visible' ? HIDDEN_MS : active.current ? FAST_MS : IDLE_MS
      timer.current = setTimeout(() => tickRef.current?.(), delay)
    }
  }, [detectNew])

  const tickRef = useRef(null)
  useEffect(() => {
    tickRef.current = tick
  }, [tick])

  useEffect(() => {
    tick()
    const wake = () => document.visibilityState === 'visible' && tick()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    return () => {
      clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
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
        announce({ messageId: data.message_id, chatId: data.chat_id, title: data.title, body: data.body })
        tick()
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [navigate, announce, tick])

  const attachChat = useCallback(
    (handle) => {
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

  const upsertChat = useCallback((chat) => {
    setChats((list) => (list.some((c) => c.id === chat.id) ? list.map((c) => (c.id === chat.id ? { ...c, ...chat } : c)) : [chat, ...list]))
  }, [])

  const removeChat = useCallback((id) => setChats((list) => list.filter((c) => c.id !== id)), [])

  const setPushActive = useCallback((v) => {
    pushActive.current = v
  }, [])

  const unreadTotal = useMemo(() => chats.reduce((sum, c) => sum + (c.is_muted || c.is_archived ? 0 : c.unread_count), 0), [chats])

  useEffect(() => {
    document.title = unreadTotal ? `(${unreadTotal}) Bastion` : 'Bastion'
    if ('setAppBadge' in navigator) (unreadTotal ? navigator.setAppBadge(unreadTotal) : navigator.clearAppBadge?.())?.catch?.(() => {})
  }, [unreadTotal])

  const value = useMemo(
    () => ({ chats, loading, refresh: tick, refreshPending: tick, patchChat, upsertChat, removeChat, unreadTotal, attachChat, detachChat, pending, setPushActive }),
    [chats, loading, tick, patchChat, upsertChat, removeChat, unreadTotal, attachChat, detachChat, pending, setPushActive],
  )
  return (
    <ChatsContext.Provider value={value}>
      {children}
      {banner && (
        <button
          type="button"
          onClick={() => {
            setBanner(null)
            navigate(`/c/${banner.chatId}`)
          }}
          className="fixed z-[95] top-3 right-3 left-3 sm:left-auto sm:w-[360px] flex items-center gap-3 p-3 rounded-2xl bg-panel border border-line shadow-[var(--shadow)] text-left animate-pop cursor-pointer safe-top"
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
