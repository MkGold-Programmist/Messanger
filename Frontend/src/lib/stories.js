import { tr } from './i18n.js'
// Истории компании: общее состояние ряда кружков и просмотрщика + помощники.
import { useEffect, useSyncExternalStore } from 'react'
import { api } from './api'
import { plural } from './format'

// Фоны текстовых историй (ключи совпадают с сервером).
export const BACKGROUNDS = {
  ember: 'radial-gradient(120% 90% at 85% 0%, #ff5a64 0%, transparent 55%), linear-gradient(160deg, #e3202f 0%, #7d0610 100%)',
  sunset: 'radial-gradient(110% 80% at 10% 0%, #ffc26b 0%, transparent 55%), linear-gradient(160deg, #ff7a45 0%, #d61f69 100%)',
  ocean: 'radial-gradient(120% 90% at 90% 10%, #5ec8ff 0%, transparent 55%), linear-gradient(165deg, #2a6df4 0%, #0b2a6b 100%)',
  mint: 'radial-gradient(120% 90% at 0% 0%, #7af0c4 0%, transparent 55%), linear-gradient(160deg, #10b981 0%, #0b5c55 100%)',
  violet: 'radial-gradient(120% 90% at 100% 0%, #c4a6ff 0%, transparent 55%), linear-gradient(160deg, #8b5cf6 0%, #3b1782 100%)',
  night: 'radial-gradient(90% 60% at 80% 100%, rgba(236,37,51,0.55) 0%, transparent 60%), linear-gradient(170deg, #26262b 0%, #070708 100%)',
  gold: 'radial-gradient(120% 90% at 20% 0%, #fff0a8 0%, transparent 55%), linear-gradient(160deg, #f5b83d 0%, #c2410c 100%)',
  rose: 'radial-gradient(120% 90% at 90% 0%, #ffc2dc 0%, transparent 55%), linear-gradient(160deg, #ff6fa8 0%, #9d174d 100%)',
  ink: 'linear-gradient(150deg,#343f58,#111827)',
  jade: 'radial-gradient(ellipse at 90% 0%,#357d68,transparent 65%),linear-gradient(145deg,#174b42,#102d32)',
  copper: 'linear-gradient(145deg,#a04f35,#482b38)',
  iris: 'radial-gradient(ellipse at 10% 0%,#765c9e,transparent 70%),linear-gradient(150deg,#44345e,#201d39)',
  bluehour: 'linear-gradient(145deg,#385f91,#172b4c)',
  berry: 'linear-gradient(145deg,#8e4567,#45213e)',
}
export const BG_KEYS = Object.keys(BACKGROUNDS)

export const REACTIONS = ['❤️', '🔥', '👏', '😂', '😮', '🎉', '👍', '🙏']

export const DURATIONS = [
  { h: 6, get label() { return tr('6 ч') } },
  { h: 12, get label() { return tr('12 ч') } },
  { h: 24, get label() { return tr('Сутки') } },
  { h: 48, get label() { return tr('2 дня') } },
  { h: 168, get label() { return tr('Неделя') } },
]

// Сколько показывать одну историю без видео.
export const STORY_MS = 6000

// «только что», «12 мин», «3 ч», «2 д».
export const ago = (iso, now = Date.now()) => {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'только что'
  if (s < 3600) return `${Math.floor(s / 60)} мин`
  if (s < 86400) return `${Math.floor(s / 3600)} ч`
  return `${Math.floor(s / 86400)} д`
}

export const leftLabel = (iso, now = Date.now()) => {
  const h = (new Date(iso).getTime() - now) / 3_600_000
  if (h <= 0) return 'истекла'
  if (h < 1) return 'исчезнет меньше чем через час'
  const n = Math.ceil(h)
  return n >= 48 ? `исчезнет через ${Math.round(n / 24)} ${plural(Math.round(n / 24), 'день', 'дня', 'дней')}` : `исчезнет через ${n} ${plural(n, 'час', 'часа', 'часов')}`
}

// Размер шрифта текстовой истории — чем короче текст, тем крупнее.
export const textSize = (text = '') => {
  const n = text.length
  return n <= 24 ? 40 : n <= 60 ? 32 : n <= 140 ? 25 : n <= 300 ? 20 : 17
}

// ---------- хранилище ----------

let snap = { data: null, loading: false }
const subs = new Set()
const emit = (patch) => {
  snap = { ...snap, ...patch }
  subs.forEach((f) => f())
}
const subscribe = (f) => {
  subs.add(f)
  return () => subs.delete(f)
}

let inflight = null
export const loadStories = () => {
  inflight ||= api
    .get('/api/stories')
    .then((data) => emit({ data }))
    .catch(() => {})
    .finally(() => {
      inflight = null
    })
  return inflight
}

// Только чтение — без собственного опроса сервера (для просмотрщика).
export const useStoriesData = () => useSyncExternalStore(subscribe, () => snap).data

export const useStories = () => {
  const s = useSyncExternalStore(subscribe, () => snap)
  useEffect(() => {
    loadStories()
    const id = setInterval(() => document.visibilityState === 'visible' && loadStories(), 60_000)
    return () => clearInterval(id)
  }, [])
  return s.data
}

// Точечно обновить историю во всех группах (просмотр, реакция, статистика).
const patchStory = (id, fn) => {
  const d = snap.data
  if (!d) return
  const fix = (g) => {
    if (!g || !g.stories.some((s) => s.id === id)) return g
    const stories = g.stories.map((s) => (s.id === id ? fn(s) : s))
    return { ...g, stories, unseen: stories.filter((s) => !s.seen).length }
  }
  const groups = d.groups.map(fix)
  emit({ data: { ...d, mine: fix(d.mine), groups, unseen: groups.reduce((n, g) => n + g.unseen, 0) } })
}

const viewed = new Set()
export const markViewed = (story) => {
  if (story.seen || story.mine || viewed.has(story.id)) return
  viewed.add(story.id)
  if (viewed.size > 2048) viewed.delete(viewed.values().next().value)
  patchStory(story.id, (s) => ({ ...s, seen: true }))
  api.post(`/api/stories/${story.id}/view`).catch(() => { viewed.delete(story.id); patchStory(story.id, s => ({ ...s, seen: false })) })
}

export const reactStory = async (story, emoji) => {
  const prev = story.reaction
  const next = prev === emoji ? null : emoji
  patchStory(story.id, (s) => ({ ...s, reaction: next, seen: true }))
  try {
    const fresh = await api.post(`/api/stories/${story.id}/react`, { emoji: next })
    patchStory(story.id, () => fresh)
    return next
  } catch (e) {
    patchStory(story.id, (s) => ({ ...s, reaction: prev }))
    throw e
  }
}

export const deleteStory = async (story) => {
  await api.del(`/api/stories/${story.id}`)
  const d = snap.data
  if (!d) return
  const cut = (g) => (g ? { ...g, stories: g.stories.filter((s) => s.id !== story.id) } : g)
  const mine = cut(d.mine)
  const groups = d.groups.map(cut).filter((g) => g.stories.length)
  emit({ data: { ...d, mine: mine?.stories.length ? mine : null, groups } })
}

export const addMyStory = (story, me) => {
  const d = snap.data || { mine: null, groups: [], unseen: 0 }
  const mine = d.mine ? { ...d.mine, stories: [...d.mine.stories, story], latest_at: story.created_at } : { author: me, stories: [story], unseen: 0, important: false, latest_at: story.created_at }
  emit({ data: { ...d, mine } })
}

// Ответ на историю — личное сообщение автору с цитатой.
export const replyToStory = async (story, author, text) => {
  const chat = await api.post('/api/chats/direct', { user_id: author.id })
  const what = story.kind === 'text' ? `«${(story.text || '').slice(0, 80)}${(story.text || '').length > 80 ? '…' : ''}»` : story.kind === 'video' ? 'видео' : 'фото'
  await api.post(`/api/chats/${chat.id}/messages`, { text: `💬 Ответ на вашу историю (${what}):\n${text}` })
  return chat
}

// ---------- подготовка фото: уменьшаем до 1440 px по длинной стороне ----------
export const compressImage = (file, max = 1440) =>
  new Promise((resolve) => {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || typeof createImageBitmap !== 'function') return resolve(file)
    createImageBitmap(file)
      .then((bmp) => {
        const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
        if (k === 1 && file.size < 1.5 * 1024 * 1024) { bmp.close(); return resolve(file) }
        const c = document.createElement('canvas')
        c.width = Math.round(bmp.width * k)
        c.height = Math.round(bmp.height * k)
        try { c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height) } finally { bmp.close() }
        c.toBlob((b) => resolve(b && b.size < file.size ? new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', 0.86)
      })
      .catch(() => resolve(file))
  })

export const videoDuration = (file) =>
  new Promise((resolve) => {
    const v = document.createElement('video')
    const url = URL.createObjectURL(file)
    v.preload = 'metadata'
    v.onloadedmetadata = () => {
      resolve(v.duration)
      URL.revokeObjectURL(url)
    }
    v.onerror = () => {
      resolve(0)
      URL.revokeObjectURL(url)
    }
    v.src = url
  })

// ---------- общий слой просмотра: истории открываются из ленты, списка чатов, аватаров ----------
let layer = { viewer: null, composer: false }
const layerSubs = new Set()
const setLayer = (patch) => {
  layer = { ...layer, ...patch }
  layerSubs.forEach((f) => f())
}
const subscribeLayer = (f) => {
  layerSubs.add(f)
  return () => layerSubs.delete(f)
}
export const useStoryLayer = () => useSyncExternalStore(subscribeLayer, () => layer)

// Порядок авторов как в ряду: сначала мои, затем остальные (непросмотренные первыми — так отдаёт сервер).
export const storyOrder = (d = snap.data) => (d ? [...(d.mine ? [d.mine] : []), ...d.groups] : [])
export const hasStories = (authorId) => storyOrder().some((g) => g.author.id === authorId && g.stories.length)

export const openStories = (authorId, el) => {
  const ids = storyOrder().map((g) => g.author.id)
  const gi = ids.indexOf(authorId)
  if (gi < 0) return false
  const r = el?.getBoundingClientRect()
  setLayer({ viewer: { ids, gi, origin: r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width } : null } })
  return true
}
export const closeStories = () => {
  setLayer({ viewer: null })
  loadStories() // просмотренные уезжают в конец ряда
}
export const openStoryComposer = () => setLayer({ composer: true })
export const closeStoryComposer = () => setLayer({ composer: false })
