import { tr } from './i18n.js'
// Лента, праздники и утренняя сводка — общие помощники.
import { useSyncExternalStore } from 'react'
import { api } from './api'
import { plural } from './format'

// ---------- счётчик новых публикаций в ленте ----------
let feedUnread = 0
let timer = null
const subs = new Set()
const emit = () => subs.forEach((f) => f())
export const refreshFeedUnread = () =>
  api
    .get('/api/feed/unread')
    .then((r) => {
      // Новые посты + непросмотренные истории коллег.
      const n = r.count + (r.stories || 0)
      if (n !== feedUnread) {
        feedUnread = n
        emit()
      }
    })
    .catch(() => {})
export const feedSeen = () => {
  feedUnread = 0
  emit()
}
const subscribe = (fn) => {
  subs.add(fn)
  if (subs.size === 1) {
    refreshFeedUnread()
    timer = setInterval(() => document.visibilityState === 'visible' && refreshFeedUnread(), 120_000)
  }
  return () => {
    subs.delete(fn)
    if (!subs.size) clearInterval(timer)
  }
}
export const useFeedUnread = () => useSyncExternalStore(subscribe, () => feedUnread)

// ---------- праздники ----------
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']

// «2026-12-04» или «12-04» → «4 декабря».
export const dayMonth = (value) => {
  if (!value) return ''
  const parts = value.split('-').map(Number)
  const [m, d] = parts.length === 3 ? parts.slice(1) : parts
  return `${d} ${MONTHS[m - 1]}`
}

export const celebrationTitle = (c) => {
  if (c.kind === 'birthday') return c.years ? `День рождения · ${c.years} ${plural(c.years, 'год', 'года', 'лет')}` : tr('День рождения')
  return `${c.years} ${plural(c.years, 'год', 'года', 'лет')} в компании`
}
export const celebrationEmoji = (c) => (c.kind === 'birthday' ? '🎂' : '🎉')
export const whenLabel = (c) => (c.in_days === 0 ? tr('сегодня') : c.in_days === 1 ? tr('завтра') : `${dayMonth(c.date)}`)

export const THANKS_BADGES = [
  ['🏆', 'Лучший результат'],
  ['🚀', 'Скорость'],
  ['💡', 'Идея'],
  ['🤝', 'Помощь'],
  ['❤️', 'Забота'],
  ['⭐', 'Профессионал'],
  ['🔥', 'Вклад'],
  ['🎯', 'В точку'],
]

// ---------- утренняя сводка ----------
const DIGEST_KEY = 'bastion.digest.seen'
export const digestSeenLocally = (date) => {
  try {
    return localStorage.getItem(DIGEST_KEY) === date
  } catch {
    return false
  }
}
export const markDigestSeen = (date) => {
  try {
    localStorage.setItem(DIGEST_KEY, date)
  } catch {
    /* приватный режим */
  }
  api.post('/api/digest/seen').catch(() => {})
}
