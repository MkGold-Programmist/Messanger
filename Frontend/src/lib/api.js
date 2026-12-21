// Клиент API CompWork.
//
// Безопасность сеанса:
// • access-токен живёт ~15 минут и хранится только в памяти вкладки (не в localStorage,
//   поэтому внедрённый скрипт не унесёт долгоживущий доступ);
// • refresh-токен — в httpOnly-cookie, JavaScript его вообще не видит;
// • при 401 клиент один раз тихо обновляет токен и повторяет запрос.
import { getLocale, tr } from './i18n.js'

const BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '')

let accessToken = null
let refreshing = null

// Старые версии хранили токен в localStorage — убираем следы.
try {
  localStorage.removeItem('bastion.token')
} catch {
  /* приватный режим */
}

export const tokenStore = {
  get: () => accessToken,
  set: (token) => {
    accessToken = token || null
  },
}

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message)
    this.status = status
    this.data = data
  }
}

export const absoluteUrl = (path) => (path && path.startsWith('/') ? `${BASE}${path}` : path)

// Состояние сети для баннера «Нет соединения».
const emitNet = (online) => window.dispatchEvent(new CustomEvent('bastion:net', { detail: online }))

// Обновление access-токена по cookie. Параллельные вызовы ждут один и тот же запрос.
export const refreshSession = () => {
  if (!refreshing) {
    // Первый вызов берёт запрос, начатый ещё в index.html (public/theme.js).
    const early = !BASE && typeof window !== 'undefined' ? window.__bootAuth : null
    if (early) window.__bootAuth = null
    refreshing = (early || fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { 'X-Bastion': '1' }, credentials: 'include' }))
      .then(async (res) => {
        if (!res.ok) throw new ApiError(res.status === 401 ? tr('Сеанс завершён') : tr('Ошибка {status}', { status: res.status }), res.status)
        const data = await res.json()
        if (!data?.access_token || !data.user) throw new ApiError(tr('Неизвестная ошибка'), 502)
        accessToken = data.access_token
        return data
      })
      .catch((error) => {
        if (error instanceof ApiError) throw error
        emitNet(false)
        throw new ApiError(tr('Нет связи с сервером. Проверьте подключение.'), 0)
      })
      .finally(() => {
        refreshing = null
      })
  }
  return refreshing
}

async function request(method, path, { body, query, signal, form, raw, keepalive, retried = false } = {}) {
  let url = `${BASE}${path}`
  if (query) {
    const params = new URLSearchParams()
    Object.entries(query).forEach(([k, v]) => v !== undefined && v !== null && params.set(k, v))
    const qs = params.toString()
    if (qs) url += `?${qs}`
  }
  const headers = { 'Accept-Language': getLocale() }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  let payload
  if (form) payload = form
  else if (raw !== undefined) {
    headers['Content-Type'] = 'application/octet-stream'
    payload = raw
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  let res
  try {
    res = await fetch(url, { method, headers, body: payload, signal, keepalive, credentials: 'include' })
  } catch (err) {
    if (err.name === 'AbortError') throw err
    emitNet(false)
    throw new ApiError(tr('Нет связи с сервером. Проверьте подключение.'), 0)
  }
  emitNet(true)

  if (res.status === 401 && !retried && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/register')) {
    try {
      await refreshSession()
      return request(method, path, { body, query, signal, form, raw, keepalive, retried: true })
    } catch (error) {
      if (error.status !== 401) throw error
      accessToken = null
      window.dispatchEvent(new Event('bastion:logout'))
    }
  }

  if (res.status === 204) return null
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = data?.detail
    const message = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail[0]?.msg : detail?.message || tr('Ошибка {status}', { status: res.status })
    const error = new ApiError(message || tr("Неизвестная ошибка"), res.status, detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : { code: data?.code })
    error.retryAfter = res.headers?.get?.('Retry-After')
    error.chatLimited = res.headers?.get?.('X-RateLimit-Scope') === 'chat'
    throw error
  }
  return data
}

export const api = {
  get: (path, query, opts) => request('GET', path, { query, ...opts }),
  post: (path, body, opts) => request('POST', path, { body, ...opts }),
  put: (path, raw, opts) => request('PUT', path, { raw, ...opts }),
  putJson: (path, body, opts = {}) => request('PUT', path, { body, ...opts }),
  patch: (path, body) => request('PATCH', path, { body }),
  del: (path) => request('DELETE', path),
  upload: (file) => {
    const form = new FormData()
    form.append('file', file)
    return request('POST', '/api/files', { form })
  },
}
