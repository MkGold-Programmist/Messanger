// Кружки, геопозиция, большие эмодзи, скорость голосовых и быстрая реакция.

const read = (key, fallback) => {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
const write = (key, value) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* приватный режим — настройка живёт до перезагрузки */
  }
}

// ---------- Большие эмодзи: сообщение из 1–3 эмодзи показывается крупно, без пузыря ----------
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|️|‍\p{Extended_Pictographic})*|\p{Regional_Indicator}{2}|[#*0-9]️?⃣|\s)+$/u
export const jumboCount = (text) => {
  if (!text || text.length > 40 || !EMOJI_ONLY.test(text)) return 0
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(text.replace(/\s+/g, ''))].length : 1
  return seg >= 1 && seg <= 3 ? seg : 0
}

// ---------- Скорость воспроизведения голосовых и кружков ----------
const RATE_KEY = 'bastion.voiceRate'
export const RATES = [1, 1.5, 2]
export const getRate = () => {
  const v = Number(read(RATE_KEY, '1'))
  return RATES.includes(v) ? v : 1
}
export const nextRate = (r) => {
  const v = RATES[(RATES.indexOf(r) + 1) % RATES.length]
  write(RATE_KEY, String(v))
  return v
}
export const rateLabel = (r) => `${String(r).replace('.', ',')}×`

// ---------- Быстрая реакция по двойному нажатию ----------
const QUICK_KEY = 'bastion.quickReaction'
export const QUICK_REACTIONS = ['👍', '❤️', '🔥', '👏', '😂', '🙏', '✅', '🎉']
export const getQuickReaction = () => {
  const v = read(QUICK_KEY, '👍')
  return QUICK_REACTIONS.includes(v) ? v : '👍'
}
export const setQuickReaction = (e) => write(QUICK_KEY, e)

// ---------- Геопозиция ----------
export const parseLocation = (text) => {
  try {
    const d = JSON.parse(text || '{}')
    if (Number.isFinite(d.lat) && Number.isFinite(d.lon)) return d
  } catch {
    /* не JSON */
  }
  return null
}

// Тайлы OpenStreetMap вокруг точки: массив {src, left, top} для окна width×height.
export const mapTiles = (lat, lon, width, height, zoom = 16) => {
  const scale = 256 * 2 ** zoom
  const px = ((lon + 180) / 360) * scale
  const rad = (lat * Math.PI) / 180
  const py = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale
  const left = px - width / 2
  const top = py - height / 2
  const max = 2 ** zoom
  const tiles = []
  for (let tx = Math.floor(left / 256); tx <= Math.floor((left + width) / 256); tx++) {
    for (let ty = Math.floor(top / 256); ty <= Math.floor((top + height) / 256); ty++) {
      if (ty < 0 || ty >= max) continue
      const x = ((tx % max) + max) % max
      tiles.push({ key: `${tx}-${ty}`, src: `https://tile.openstreetmap.org/${zoom}/${x}/${ty}.png`, left: tx * 256 - left, top: ty * 256 - top })
    }
  }
  return tiles
}

export const mapLinks = (lat, lon) => ({
  yandex: `https://yandex.ru/maps/?pt=${lon},${lat}&z=17&l=map`,
  google: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`,
})

export const accuracyLabel = (m) => (!m ? '' : m >= 1000 ? `точность ~${(m / 1000).toFixed(1).replace('.', ',')} км` : `точность ~${Math.round(m)} м`)

// ---------- Кружки ----------
export const ROUND_MAX_SECONDS = 60
export const pickVideoMime = () => {
  if (typeof MediaRecorder === 'undefined') return ''
  return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m)) || ''
}

// Короткая подпись сообщения для ответа и цитаты (вместо служебного JSON).
export const shortPreview = (m) => {
  if (!m) return ''
  if (m.kind === 'sticker') return 'Стикер'
  if (m.kind === 'gif') return 'GIF'
  if (m.kind === 'round') return '⭕ Видеосообщение'
  if (m.kind === 'location') return '📍 Геопозиция'
  if (m.kind === 'contact') return `👤 ${m.contact?.display_name || 'Контакт'}`
  return m.text || m.file?.name || 'Вложение'
}
