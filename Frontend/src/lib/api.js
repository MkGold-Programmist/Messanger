// Клиент API CompWork.
//
// Безопасность сеанса:
// • access-токен живёт ~15 минут и хранится только в памяти вкладки (не в localStorage,
//   поэтому внедрённый скрипт не унесёт долгоживущий доступ);
// • refresh-токен — в httpOnly-cookie, JavaScript его вообще не видит;
// • при 401 клиент один раз тихо обновляет токен и повторяет запрос.
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
// Прямой адрес API без прокси фронтенда. Нужен там, где серверу важен настоящий IP
// клиента (проверка офисной сети при отметке рабочего дня): прокси подставил бы свой.
const DIRECT = (import.meta.env.VITE_DIRECT_API_URL || '').replace(/\/$/, '')
let directBroken = false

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
    refreshing = fetch(`${BASE}/api/auth/refresh`, { method: 'POST', headers: { 'X-Bastion': '1' }, credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new ApiError('Сеанс завершён', res.status)
        const data = await res.json()
        accessToken = data.access_token
        return data
      })
      .finally(() => {
        refreshing = null
      })
  }
  return refreshing
}

async function request(method, path, { body, query, signal, form, raw, retried = false, direct = false } = {}) {
  const base = direct && DIRECT && !directBroken ? DIRECT : BASE
  let url = `${base}${path}`
  if (query) {
    const params = new URLSearchParams()
    Object.entries(query).forEach(([k, v]) => v !== undefined && v !== null && params.set(k, v))
    const qs = params.toString()
    if (qs) url += `?${qs}`
  }
  const headers = {}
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
    res = await fetch(url, { method, headers, body: payload, signal, credentials: 'include' })
  } catch (err) {
    if (err.name === 'AbortError') throw err
    if (base !== BASE) {
      // Прямой адрес недоступен (CORS, блокировка) — дальше ходим через прокси.
      directBroken = true
      return request(method, path, { body, query, signal, form, raw, retried })
    }
    emitNet(false)
    throw new ApiError('Нет связи с сервером. Проверьте подключение.', 0)
  }
  emitNet(true)

  if (res.status === 401 && !retried && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/register')) {
    try {
      await refreshSession()
      return request(method, path, { body, query, signal, form, raw, retried: true, direct })
    } catch {
      accessToken = null
      window.dispatchEvent(new Event('bastion:logout'))
    }
  }

  if (res.status === 204) return null
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = data?.detail
    const message = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail[0]?.msg : detail?.message || `Ошибка ${res.status}`
    throw new ApiError(message || 'Неизвестная ошибка', res.status, detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : null)
  }
  return data
}

export const api = {
  get: (path, query, opts) => request('GET', path, { query, ...opts }),
  post: (path, body, opts) => request('POST', path, { body, ...opts }),
  put: (path, raw, opts) => request('PUT', path, { raw, ...opts }),
  putJson: (path, body) => request('PUT', path, { body }),
  patch: (path, body) => request('PATCH', path, { body }),
  del: (path) => request('DELETE', path),
  upload: (file) => {
    const form = new FormData()
    form.append('file', file)
    return request('POST', '/api/files', { form })
  },
}
