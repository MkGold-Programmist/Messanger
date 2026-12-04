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
export const syncDraft = (chatId, text, delay = 1500) => {
  clearTimeout(timers.get(chatId))
  timers.set(
    chatId,
    setTimeout(() => {
      timers.delete(chatId)
      api.putJson(`/api/chats/${chatId}/draft`, { text }).catch(() => {})
    }, delay),
  )
}
export const flushDraft = (chatId, text) => {
  if (!timers.has(chatId)) return
  clearTimeout(timers.get(chatId))
  timers.delete(chatId)
  api.putJson(`/api/chats/${chatId}/draft`, { text }).catch(() => {})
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
