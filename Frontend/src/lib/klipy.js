import { tr } from './i18n.js'
// Klipy по своим правилам: поиск идёт прямо из браузера, файлы грузятся с их CDN без перезаливки.
const BASE = 'https://api.klipy.com/api/v1'

const pick = (f, sizes) => {
  for (const s of sizes) {
    const v = f?.[s]?.gif
    if (v?.url) return v
  }
  return null
}

const errorText = (status, body) => {
  const m = body?.errors?.message
  const msg = (Array.isArray(m) ? m[0] : m) || body?.message
  const hint = status === 401 || status === 403 || status === 404 || /key/i.test(msg || '') ? ' Проверьте ключ Klipy в «Защите».' : ''
  return `Klipy: ${msg || `ошибка ${status}`}${hint}`
}

export const klipySearch = async ({ key, customer_id }, q, page = 1, signal) => {
  const params = new URLSearchParams({ page: String(page), per_page: '24', customer_id, locale: 'ru' })
  if (q) params.set('q', q)
  let res
  try {
    res = await fetch(`${BASE}/${encodeURIComponent(key)}/gifs/${q ? 'search' : 'trending'}?${params}`, { signal })
  } catch (e) {
    if (e.name === 'AbortError') throw e
    throw new Error(tr("Klipy недоступен — проверьте подключение к интернету"), { cause: e })
  }
  let body = null
  try {
    body = await res.json()
  } catch {
    /* пустой ответ */
  }
  if (!res.ok || body?.result === false) throw new Error(errorText(res.status, body))
  const box = body?.data || {}
  const items = (box.data || [])
    .filter((r) => r && (r.type == null || r.type === 'gif'))
    .map((r) => {
      const small = pick(r.file, ['sm', 'xs', 'md'])
      const full = pick(r.file, ['md', 'hd', 'sm'])
      if (!small || !full) return null
      return {
        id: String(r.id ?? r.slug),
        slug: r.slug ? String(r.slug).slice(0, 120) : null,
        title: (r.title || '').slice(0, 120),
        preview: small.url,
        url: full.url,
        w: Math.max(1, Math.round(full.width || small.width || 1)),
        h: Math.max(1, Math.round(full.height || small.height || 1)),
      }
    })
    .filter(Boolean)
  return { items, next: box.has_next ? (box.current_page || page) + 1 : null }
}

// Сообщаем Klipy, что GIF отправлен (улучшает выдачу). Ошибки не важны.
export const klipyShare = ({ key, customer_id }, slug) => {
  if (!slug) return
  fetch(`${BASE}/${encodeURIComponent(key)}/gifs/share/${encodeURIComponent(slug)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customer_id }),
  }).catch(() => {})
}

export const parseGif = (text) => {
  try {
    const d = JSON.parse(text || '{}')
    if (typeof d.url === 'string' && d.url.startsWith('https://')) return d
  } catch {
    /* не JSON */
  }
  return null
}
