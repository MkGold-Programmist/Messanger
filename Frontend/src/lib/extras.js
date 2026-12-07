// Быстрые ответы, коллекция GIF и черновики — общие для всех чатов кэши.
import { api } from './api'

let replies = null
let repliesInflight = null
export const loadQuickReplies = (force = false) => {
  if (replies && !force) return Promise.resolve(replies)
  if (repliesInflight) return repliesInflight
  repliesInflight = api
    .get('/api/quick-replies')
    .then((d) => (replies = d))
    .catch(() => (replies = []))
    .finally(() => (repliesInflight = null))
  return repliesInflight
}
export const quickRepliesChanged = () => {
  replies = null
}

// «/спа» в начале строки → подсказки быстрых ответов.
export const slashQuery = (text, caret) => {
  const m = /^\/([\p{L}\d_-]{0,32})$/u.exec(text.slice(0, caret))
  return m ? m[1].toLowerCase() : null
}

let gifs = null
export const loadGifs = (force = false) => {
  if (gifs && !force) return Promise.resolve(gifs)
  return api.get('/api/gifs').then((d) => (gifs = d))
}
export const setGifs = (items) => {
  if (gifs) gifs = { ...gifs, items }
}

// Черновики на сервере: сохраняем с паузой, чтобы не слать запрос на каждую букву.
const timers = new Map()
const pending = new Map() // chatId → текст, который ещё не ушёл на сервер
const putDraft = (chatId, text, keepalive = false) => api.putJson(`/api/chats/${chatId}/draft`, { text }, { keepalive }).catch(() => {})
export const syncDraft = (chatId, text, delay = 1500) => {
  clearTimeout(timers.get(chatId))
  pending.set(chatId, text)
  timers.set(
    chatId,
    setTimeout(() => {
      timers.delete(chatId)
      pending.delete(chatId)
      putDraft(chatId, text)
    }, delay),
  )
}
// Закрыли вкладку или свернули приложение до паузы — дописываем черновики сразу,
// иначе на другом устройстве их не будет.
const flushAll = () => {
  pending.forEach((text, chatId) => {
    clearTimeout(timers.get(chatId))
    timers.delete(chatId)
    putDraft(chatId, text, true)
  })
  pending.clear()
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushAll)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushAll())
}
// Отправили сообщение — отменяем отложенное сохранение черновика, иначе через 1,5 с
// на сервер уйдёт уже отправленный текст и вернётся в поле ввода.
export const cancelDraft = (chatId) => {
  clearTimeout(timers.get(chatId))
  timers.delete(chatId)
  pending.delete(chatId)
}
// Отправить отложенный черновик сразу (при уходе из чата) — именно то, что ждало отправки.
export const flushDraft = (chatId) => {
  if (!timers.has(chatId)) return
  const text = pending.get(chatId) ?? ''
  clearTimeout(timers.get(chatId))
  timers.delete(chatId)
  pending.delete(chatId)
  putDraft(chatId, text)
}

export const AI_LANGS = [
  ['ru', 'Русский'],
  ['en', 'Английский'],
  ['kk', 'Казахский'],
  ['uz', 'Узбекский'],
  ['tg', 'Таджикский'],
  ['de', 'Немецкий'],
  ['zh', 'Китайский'],
  ['tr', 'Турецкий'],
  ['es', 'Испанский'],
  ['fr', 'Французский'],
]

// Текущее время для обработчиков событий (вне рендера).
export const nowMs = () => Date.now()
