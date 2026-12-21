// Очередь отправки без сети: сообщение не теряется и уходит само, как только связь вернётся.
// Хранится в localStorage — переживает перезагрузку страницы и закрытие вкладки.
// У каждого сообщения свой client_id: если ответ сервера потерялся, повтор не создаст дубль.
import { useSyncExternalStore } from 'react'
import { createDelivery } from './delivery.js'
import { api } from './api'

const PREFIX = 'bastion.outbox'
let owner = null
let generation = 0
const keyFor = () => owner ? PREFIX+'.'+owner : null
const listeners = new Set()
let cache = null
let running = false
let delivery = createDelivery()
let timer
let started = false

const read = () => {
  if (cache) return cache
  if (!owner) return EMPTY
  try {
    const list = JSON.parse(localStorage.getItem(keyFor()) || '[]')
    cache = Array.isArray(list) ? list : []
  } catch {
    cache = []
  }
  return cache
}

const write = (list) => {
  cache = list
  try {
    const key = keyFor()
    if (key && list.length) localStorage.setItem(key, JSON.stringify(list))
    else if (key) localStorage.removeItem(key)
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
  if (!owner || item.message.sender.id !== owner) return
  write([...read().filter((i) => i.key !== item.key), item])
}

// Выход из аккаунта: чужие неотправленные сообщения не должны уйти от имени следующего пользователя.
export const clearOutbox = () => {
  generation++
  clearTimeout(timer)
  delivery = createDelivery()
  write([])
}
export const setOutboxOwner = id => {
  if ((id || null) === owner) return
  owner = id || null
  generation++
  clearTimeout(timer)
  delivery = createDelivery()
  cache = null
  listeners.forEach(fn=>fn())
  if (owner) flushOutbox()
}

export const flushOutbox = async () => {
  if (!owner || running || !read().length) return
  clearTimeout(timer)
  const epoch = generation
  running = true
  try {
    await delivery.drain(
      read(),
      () => epoch === generation,
      item => api.post(`/api/chats/${item.chatId}/messages`, item.body),
      (item, saved, error) => {
        write(read().filter(i => i.key !== item.key))
        if (error) emit('failed', { ...item, error: error.message })
        else emit('sent', { ...item, saved })
      },
    )
  } finally {
    running = false
    // Include items added during a request, even after a change of account.
    if (owner && read().length) {
      timer = setTimeout(flushOutbox, Math.min(60000, delivery.nextDelay(read())))
    }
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
    if (e.key === keyFor()) {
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
