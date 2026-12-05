// Очередь отправки без сети: сообщение не теряется и уходит само, как только связь вернётся.
// Хранится в localStorage — переживает перезагрузку страницы и закрытие вкладки.
// У каждого сообщения свой client_id: если ответ сервера потерялся, повтор не создаст дубль.
import { useSyncExternalStore } from 'react'
import { api } from './api'

const KEY = 'bastion.outbox'
const listeners = new Set()
let cache = null
let running = false
let started = false

const read = () => {
  if (cache) return cache
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]')
    cache = Array.isArray(list) ? list : []
  } catch {
    cache = []
  }
  return cache
}

const write = (list) => {
  cache = list
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
  } catch {
    /* приватный режим: очередь живёт до закрытия вкладки */
  }
  listeners.forEach((fn) => fn())
}

const emit = (type, detail) => window.dispatchEvent(new CustomEvent(`bastion:outbox-${type}`, { detail }))

export const newClientId = () => {
  const raw = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  return `c${raw.replace(/-/g, '')}`.slice(0, 32)
}

export const hasQueued = (chatId) => read().some((i) => i.chatId === chatId)

// item: { key (client_id), chatId, body (как для POST), message (оптимистичное), retry (для «Повторить») }
export const enqueue = (item) => {
  write([...read().filter((i) => i.key !== item.key), item])
}

// Выход из аккаунта: чужие неотправленные сообщения не должны уйти от имени следующего пользователя.
export const clearOutbox = () => write([])

export const flushOutbox = async () => {
  if (running || !read().length) return
  running = true
  try {
    for (const item of [...read()]) {
      try {
        const saved = await api.post(`/api/chats/${item.chatId}/messages`, item.body)
        write(read().filter((i) => i.key !== item.key))
        emit('sent', { ...item, saved })
      } catch (e) {
        // Сети всё ещё нет или сеанс истёк — попробуем позже, порядок сохраняется.
        if (!e.status || e.status === 401 || e.status >= 500) break
        write(read().filter((i) => i.key !== item.key))
        emit('failed', { ...item, error: e.message })
      }
    }
  } finally {
    running = false
  }
}

// Запускается один раз: при появлении сети, при возврате на вкладку и раз в 15 секунд.
export const startOutbox = () => {
  if (started) return
  started = true
  const kick = () => flushOutbox()
  window.addEventListener('online', kick)
  window.addEventListener('bastion:net', (e) => e.detail && kick())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && kick())
  setInterval(() => read().length && kick(), 15000)
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      cache = null
      listeners.forEach((fn) => fn())
    }
  })
  kick()
}

const subscribe = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const EMPTY = []
export const useOutbox = () => useSyncExternalStore(subscribe, () => cache || read() || EMPTY)
