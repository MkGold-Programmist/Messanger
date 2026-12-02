const pad = (n) => String(n).padStart(2, '0')

export const toDate = (value) => (value ? new Date(value) : null)

export const timeHM = (value) => {
  const d = toDate(value)
  return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : ''
}

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

// Время в списке чатов: сегодня — часы, на неделе — день недели, иначе дата.
export const listTime = (value) => {
  const d = toDate(value)
  if (!d) return ''
  const now = new Date()
  if (sameDay(d, now)) return timeHM(d)
  const diff = (now - d) / 86400000
  if (diff < 6) return WEEKDAYS[d.getDay()]
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}${d.getFullYear() !== now.getFullYear() ? `.${String(d.getFullYear()).slice(2)}` : ''}`
}

export const dayLabel = (value) => {
  const d = toDate(value)
  const now = new Date()
  if (sameDay(d, now)) return 'Сегодня'
  const y = new Date(now)
  y.setDate(now.getDate() - 1)
  if (sameDay(d, y)) return 'Вчера'
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`
}

export const isSameDay = (a, b) => sameDay(toDate(a), toDate(b))

export const lastSeen = (user) => {
  if (!user) return ''
  if (user.online) return 'в сети'
  if (user.last_seen_hidden || !user.last_seen_at) return 'был(а) недавно'
  const d = toDate(user.last_seen_at)
  const mins = Math.floor((Date.now() - d) / 60000)
  if (mins < 1) return 'был(а) только что'
  if (mins < 60) return `был(а) ${mins} мин. назад`
  if (sameDay(d, new Date())) return `был(а) в ${timeHM(d)}`
  return `был(а) ${dayLabel(d).toLowerCase()} в ${timeHM(d)}`
}

export const fileSize = (bytes) => {
  if (!bytes && bytes !== 0) return ''
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`
}

export const initials = (name = '') =>
  name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase() || '?'

// Стабильный цвет аватара по id — как в Telegram.
const AVATAR_COLORS = ['#c4323f', '#d0663a', '#b98a2c', '#4f8a5b', '#3d74a6', '#7259a3', '#a84a76', '#56656f']
export const avatarColor = (id = '') => {
  // FNV-1a: равномерно распределяет даже похожие UUID.
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}

export const ttlOptions = [
  { value: 0, label: 'Выключено' },
  { value: 30, label: '30 секунд' },
  { value: 300, label: '5 минут' },
  { value: 3600, label: '1 час' },
  { value: 86400, label: '1 день' },
  { value: 604800, label: '1 неделя' },
]

export const ttlShort = (s) => {
  if (!s) return ''
  if (s < 60) return `${s}с`
  if (s < 3600) return `${Math.round(s / 60)}м`
  if (s < 86400) return `${Math.round(s / 3600)}ч`
  return `${Math.round(s / 86400)}д`
}

export const plural = (n, one, few, many) => {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few
  return many
}

export const membersLabel = (n) => `${n} ${plural(n, 'участник', 'участника', 'участников')}`

// Сжатие изображения для аватарки → data URL (≤ ~300 КБ).
export const imageToDataUrl = (file, size = 320) =>
  new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      // Квадратная обрезка по центру и уменьшение до size×size.
      const side = Math.min(img.width, img.height)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = Math.min(size, side)
      canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Не удалось прочитать изображение'))
    }
    img.src = url
  })

export const deadlineLabel = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `до ${dayLabel(d).toLowerCase()}, ${timeHM(d)}`
}

// Быстрые сроки для визы.
export const deadlinePresets = () => {
  const now = new Date()
  const at = (days, h, m = 0) => {
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    d.setHours(h, m, 0, 0)
    return d
  }
  const list = [{ label: 'Без срока', value: null }, { label: 'Через час', value: new Date(now.getTime() + 3600e3) }]
  if (now.getHours() < 17) list.push({ label: 'Сегодня до 18:00', value: at(0, 18) })
  list.push({ label: 'Завтра до 12:00', value: at(1, 12) }, { label: 'Через 3 дня', value: at(3, 18) })
  return list
}

// Своё фото на фон чата: уменьшаем до 1600px по длинной стороне, JPEG ~70%.
export const imageToWallpaper = (file, max = 1600) =>
  new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      let quality = 0.72
      let data = canvas.toDataURL('image/jpeg', quality)
      while (data.length > 850000 && quality > 0.35) {
        quality -= 0.1
        data = canvas.toDataURL('image/jpeg', quality)
      }
      resolve(data)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Не удалось прочитать изображение'))
    }
    img.src = url
  })

// Быстрые варианты «Отправить позже».
export const schedulePresets = () => {
  const now = new Date()
  const at = (days, h, m = 0) => {
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    d.setHours(h, m, 0, 0)
    return d
  }
  const list = [{ label: 'Через час', value: new Date(now.getTime() + 3600e3) }]
  if (now.getHours() < 17) list.push({ label: 'Сегодня в 18:00', value: at(0, 18) })
  list.push({ label: 'Завтра в 9:00', value: at(1, 9) })
  const toMonday = ((8 - now.getDay()) % 7) || 7
  list.push({ label: 'В понедельник в 9:00', value: at(toMonday, 9) })
  return list
}

export const scheduleLabel = (iso) => {
  const d = new Date(iso)
  return `${dayLabel(d).toLowerCase()} в ${timeHM(d)}`
}
