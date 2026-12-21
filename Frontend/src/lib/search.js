// Умный поиск: «не та раскладка» (ghbdtn → привет) и опечатки (fuse.js, грузится по требованию).
const EN = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./"
const RU = 'ёйцукенгшщзхъфывапролджэячсмитьбю.'
const toRu = new Map([...EN].map((c, i) => [c, RU[i]]))
const toEn = new Map([...RU].map((c, i) => [c, EN[i]]))

// Текст, набранный не в той раскладке, — в правильной. null, если исправлять нечего.
export const fixLayout = (s) => {
  const low = (s || '').toLowerCase()
  if (!low.trim()) return null
  const latin = /[a-z]/.test(low) && !/[а-яё]/.test(low)
  const cyr = /[а-яё]/.test(low) && !/[a-z]/.test(low)
  if (!latin && !cyr) return null
  const map = latin ? toRu : toEn
  const out = [...low].map((c) => map.get(c) ?? c).join('')
  return out === low ? null : out
}

// Все варианты запроса: как набрали и в другой раскладке.
export const queryVariants = (q) => {
  const t = (q || '').trim()
  if (!t) return []
  const fixed = fixLayout(t)
  return fixed ? [t, fixed] : [t]
}

// Нечёткий поиск (fuse.js, ~12 КБ) грузится только при первом поиске, а не со всем приложением.
let loading = null
export const loadFuzzy = () => (loading ||= import('./fuzzy').then((m) => m.fuzzy))

// Пока библиотека грузится — простой поиск по подстроке (с учётом раскладки).
export const plainSearch = (list, get) => (q, limit = 20) => {
  const vs = queryVariants(q).map((v) => v.toLowerCase())
  return list.filter((x) => vs.some((v) => (get(x) || '').toLowerCase().includes(v))).slice(0, limit)
}

// Объединить списки без повторов (по id), сохраняя порядок.
export const mergeById = (...lists) => {
  const seen = new Set()
  const out = []
  for (const l of lists) for (const x of l || []) if (!seen.has(x.id)) { seen.add(x.id); out.push(x) }
  return out
}

export async function searchRemote(term, request) {
  const responses = await Promise.allSettled(queryVariants(term).map(request))
  const ok = responses.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value)
  const offline = responses.every(r => r.status === 'rejected' && r.reason?.status === 0)
  return {
    chats: mergeById(...ok.map(r => r.chats)),
    users: mergeById(...ok.map(r => r.users)),
    messages: mergeById(...ok.map(r => r.messages)),
    error: ok.length === responses.length ? null : ok.length ? 'partial' : offline ? 'offline' : 'server',
  }
}
