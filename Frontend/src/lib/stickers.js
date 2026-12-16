// Встроенный набор стикеров «Бастик» — персонаж-башенка, рисуется SVG на клиенте.
// eyes: happy | open | wide | closed | heart | angry | sad | wink | stars | side
// mouth: smile | grin | o | flat | sad | tongue | teeth | wobble
// pose: idle | wave | thumbs | up | hug | point | shrug | facepalm
import { api } from './api'
import { COMPWORK_STICKERS } from './compworkStickers.js'
export { COMPWORK_PACKS, matchesSticker } from './compworkStickers.js'

export const BASTION_STICKERS = [
  { name: 'hi', label: 'Привет!', emoji: '👋', eyes: 'happy', mouth: 'grin', pose: 'wave', body: '#e5484d' },
  { name: 'thumbs', label: 'Принято', emoji: '👍', eyes: 'wink', mouth: 'smile', pose: 'thumbs', body: '#e5484d' },
  { name: 'thanks', label: 'Спасибо!', emoji: '🙏', eyes: 'closed', mouth: 'smile', pose: 'hug', body: '#f07a3a', extra: 'sparkles' },
  { name: 'party', label: 'Ура!', emoji: '🎉', eyes: 'happy', mouth: 'grin', pose: 'up', body: '#8b5cf6', extra: 'confetti' },
  { name: 'love', label: 'Обожаю', emoji: '❤️', eyes: 'heart', mouth: 'smile', pose: 'hug', body: '#e0457b', extra: 'hearts' },
  { name: 'lol', label: 'Ха-ха', emoji: '😂', eyes: 'closed', mouth: 'teeth', pose: 'idle', body: '#f2b02d', extra: 'tears' },
  { name: 'think', label: 'Хм…', emoji: '🤔', eyes: 'side', mouth: 'flat', pose: 'point', body: '#3f8ee6', extra: 'question' },
  { name: 'wow', label: 'Ого!', emoji: '😮', eyes: 'wide', mouth: 'o', pose: 'up', body: '#14a3b8', extra: 'lines' },
  { name: 'sad', label: 'Грустно', emoji: '😢', eyes: 'sad', mouth: 'sad', pose: 'idle', body: '#5b7bd5', extra: 'tear' },
  { name: 'angry', label: 'Ну всё!', emoji: '😡', eyes: 'angry', mouth: 'teeth', pose: 'idle', body: '#c62828', extra: 'steam' },
  { name: 'coffee', label: 'Кофе-брейк', emoji: '☕', eyes: 'happy', mouth: 'smile', pose: 'idle', body: '#a0663a', extra: 'coffee' },
  { name: 'sleep', label: 'Сплю', emoji: '😴', eyes: 'closed', mouth: 'o', pose: 'idle', body: '#5b5fc7', extra: 'zzz' },
  { name: 'work', label: 'В работе', emoji: '💻', eyes: 'open', mouth: 'flat', pose: 'idle', body: '#2f7de1', extra: 'laptop' },
  { name: 'done', label: 'Готово!', emoji: '✅', eyes: 'happy', mouth: 'grin', pose: 'thumbs', body: '#1f9d55', extra: 'check' },
  { name: 'deadline', label: 'Горит!', emoji: '🔥', eyes: 'wide', mouth: 'wobble', pose: 'facepalm', body: '#e0521b', extra: 'fire' },
  { name: 'idea', label: 'Идея!', emoji: '💡', eyes: 'stars', mouth: 'grin', pose: 'point', body: '#e3a008', extra: 'bulb' },
  { name: 'yes', label: 'Согласен', emoji: '🙆', eyes: 'happy', mouth: 'smile', pose: 'up', body: '#1f9d55' },
  { name: 'no', label: 'Не-а', emoji: '🙅', eyes: 'open', mouth: 'flat', pose: 'shrug', body: '#6b7280', extra: 'cross' },
  { name: 'sorry', label: 'Извини', emoji: '😅', eyes: 'sad', mouth: 'wobble', pose: 'shrug', body: '#d97706', extra: 'sweat' },
  { name: 'fire', label: 'Огонь!', emoji: '🚀', eyes: 'stars', mouth: 'grin', pose: 'thumbs', body: '#d71f2b', extra: 'rocket' },
  { name: 'call', label: 'Созвон?', emoji: '📞', eyes: 'open', mouth: 'smile', pose: 'idle', body: '#0e9f6e', extra: 'phone' },
  { name: 'vacation', label: 'Я в отпуске', emoji: '🏖', eyes: 'closed', mouth: 'smile', pose: 'idle', body: '#0ea5e9', extra: 'shades' },
  { name: 'hug', label: 'Обнимаю', emoji: '🤗', eyes: 'happy', mouth: 'smile', pose: 'hug', body: '#ec6aa0', extra: 'hearts' },
  { name: 'ok', label: 'Окей', emoji: '👌', eyes: 'wink', mouth: 'tongue', pose: 'wave', body: '#7c3aed' },
]

export const COMFORT_STICKERS = [
  ['on-it','Взял в работу','💼','#5276bd'], ['review','Нужен второй взгляд','🔎','#8059ba'],
  ['blocked','Есть блокер','🚧','#bd6136'], ['bug','Поймал баг','🐞','#b44b61'],
  ['ship','Можно выпускать','🚀','#308569'], ['context','Контекст, пожалуйста','🧩','#387e97'],
  ['focus','Фокус до 15:00','🎧','#6458ae'], ['hero','Ты спас день','🌟','#ac692d'],
].map(([name,label,emoji,body]) => ({name,label,emoji,body,comfort:true}))

export const stickerByName = Object.fromEntries([...BASTION_STICKERS, ...COMPWORK_STICKERS, ...COMFORT_STICKERS].map((s) => [s.name, s]))

// ---------- общий кэш: наборы компании, избранное, недавние ----------

let packs = null
let inflight = null
export const loadStickers = (force = false) => {
  if (packs && !force) return Promise.resolve(packs)
  if (inflight) return inflight
  inflight = api
    .get('/api/stickers')
    .then((d) => (packs = d))
    .finally(() => (inflight = null))
  return inflight
}
export const stickerFromCache = (ref) => {
  if (!packs || !ref?.startsWith('pack/')) return null
  for (const p of packs.packs) {
    const s = p.stickers.find((x) => x.ref === ref)
    if (s) return s
  }
  return null
}

const RECENT_KEY = 'bastion.stickers.recent'
export const recentStickers = () => {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    return Array.isArray(list) ? list.filter(r => typeof r === 'string').slice(0, 16) : []
  } catch {
    return []
  }
}
export const pushRecentSticker = (ref) => {
  try {
    const next = [ref, ...recentStickers().filter((r) => r !== ref)].slice(0, 16)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    /* приватный режим */
  }
}
