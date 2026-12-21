import { trimChats } from './timeline.js'
import { studioSnapshot } from './studio'
// Кэш открытых чатов — в памяти вкладки, не на диске (это корпоративная переписка).
// Повторное открытие чата мгновенное, с сервера догружается только разница.
// Самые свежие чаты подгружаются заранее, пока пользователь смотрит список.
import { api } from './api'

const cache = new Map()
const limited = () => studioSnapshot().performance || navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || '')
const LIMIT = 18
const inflight = new Map()
let generation = 0

export const getCachedChat = (id) => cache.get(id)

export const rememberChat = (id, entry) => {
  cache.delete(id)
  cache.set(id, entry)
  trimChats(cache, LIMIT, limited() ? 450 : 1200)
}

export const pendingChat = id => inflight.get(id)

export const prefetchChat = (id) => {
  if (limited() || !id || cache.has(id) || inflight.has(id)) return inflight.get(id)
  const epoch = generation
  const job = Promise.all([api.get(`/api/chats/${id}/messages`, { limit: 50 }), api.get(`/api/chats/${id}`)])
    .then(([page, info]) => {
      if (epoch === generation && !cache.has(id)) {
        rememberChat(id, {
          messages: page.messages,
          hasMore: page.has_more,
          details: info,
          readState: Object.fromEntries(info.members.map((m) => [m.id, m.last_read_id])),
          since: page.server_time,
          prefetched: true,
        })
        return [page, info]
      }
    })
    .catch(() => {})
    .finally(() => { if (epoch === generation) inflight.delete(id) })
  inflight.set(id, job)
  return job
}

// Фоновая предзагрузка нескольких чатов по очереди, когда браузер простаивает.
export const prefetchMany = (ids) => {
  if (limited()) return
  const epoch = generation
  const queue = ids.filter((id) => !cache.has(id)).slice(0, 3)
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 300))
  const next = () => {
    if (epoch !== generation) return
    const id = queue.shift()
    if (!id) return
    idle(() => { if (epoch === generation) prefetchChat(id)?.finally(next) ?? next() })
  }
  next()
}

export const clearChatCache = () => {
  generation++
  cache.clear()
  inflight.clear()
}
