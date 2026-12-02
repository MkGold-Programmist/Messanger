/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { useApp } from './AppContext'

const ChatsContext = createContext(null)
const POLL_MS = 4000

// Список чатов с опросом сервера + локальные уведомления о новых сообщениях.
export const ChatsProvider = ({ children }) => {
  const { user } = useApp()
  const [chats, setChats] = useState([])
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState([])
  const lastSeenIds = useRef(new Map())
  const firstLoad = useRef(true)
  const activeChatRef = useRef(null)

  const notify = useCallback((list) => {
    const prev = lastSeenIds.current
    for (const chat of list) {
      const last = chat.last_message
      const before = prev.get(chat.id)
      if (
        !firstLoad.current &&
        last &&
        last.id !== before &&
        last.sender_id &&
        last.sender_id !== user?.id &&
        !chat.is_muted &&
        (document.hidden || activeChatRef.current !== chat.id)
      ) {
        if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
          try {
            const n = new Notification(chat.title, { body: chat.type === 'group' ? `${last.sender_name}: ${last.text}` : last.text, tag: chat.id, silent: false })
            n.onclick = () => {
              window.focus()
              window.history.pushState({}, '', `/c/${chat.id}`)
              window.dispatchEvent(new PopStateEvent('popstate'))
            }
          } catch { /* ignore */ }
        }
      }
      if (last) prev.set(chat.id, last.id)
    }
    firstLoad.current = false
  }, [user?.id])

  const refreshPending = useCallback(async () => {
    try {
      setPending(await api.get('/api/requests/pending'))
    } catch {
      /* повторим позже */
    }
  }, [])

  const refresh = useCallback(async () => {
    refreshPending()
    try {
      const list = await api.get('/api/chats')
      setChats(list)
      notify(list)
    } catch {
      /* ошибка сети — попробуем на следующем тике */
    } finally {
      setLoading(false)
    }
  }, [notify, refreshPending])

  useEffect(() => {
    refresh()
    const id = setInterval(() => {
      refresh()
    }, POLL_MS)
    const onFocus = () => refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(id)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  const patchChat = useCallback((id, patch) => {
    setChats((list) => list.map((c) => (c.id === id ? { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } : c)))
  }, [])

  const upsertChat = useCallback((chat) => {
    setChats((list) => (list.some((c) => c.id === chat.id) ? list.map((c) => (c.id === chat.id ? { ...c, ...chat } : c)) : [chat, ...list]))
  }, [])

  const removeChat = useCallback((id) => setChats((list) => list.filter((c) => c.id !== id)), [])

  const setActiveChatId = useCallback((id) => {
    activeChatRef.current = id
  }, [])

  const unreadTotal = useMemo(() => chats.reduce((sum, c) => sum + (c.is_muted || c.is_archived ? 0 : c.unread_count), 0), [chats])

  useEffect(() => {
    document.title = unreadTotal ? `(${unreadTotal}) Bastion` : 'Bastion'
  }, [unreadTotal])

  const value = useMemo(
    () => ({ chats, loading, refresh, patchChat, upsertChat, removeChat, unreadTotal, setActiveChatId, pending, refreshPending }),
    [chats, loading, refresh, patchChat, upsertChat, removeChat, unreadTotal, setActiveChatId, pending, refreshPending],
  )
  return <ChatsContext.Provider value={value}>{children}</ChatsContext.Provider>
}

export const useChats = () => useContext(ChatsContext)
