export const languages = { ru: 'Русский', en: 'English', tg: 'Тоҷикӣ' }
const loaders = { en: () => import('../locales/en.js'), tg: () => import('../locales/tg.js') }
let catalog = {}
let requestId = 0
const storageKey = 'compwork:language'
const listeners = new Set()

export function resolveLocale(saved, preferred = []) {
  if (Object.hasOwn(languages, saved)) return saved
  for (const tag of preferred) {
    const language = String(tag).toLowerCase().split('-')[0]
    if (Object.hasOwn(languages, language)) return language
  }
  return 'ru'
}

function initialLocale() {
  if (typeof window === 'undefined') return 'ru'
  let saved
  try { saved = window.localStorage.getItem(storageKey) } catch { /* Storage may be disabled. */ }
  return resolveLocale(saved, window.navigator.languages || [window.navigator.language])
}

let locale = 'ru'
export const getLocale = () => locale
export const subscribeLocale = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

async function applyLocale(next, persist) {
  if (!Object.hasOwn(languages, next)) return
  const request = ++requestId
  const messages = next === 'ru' ? {} : (await loaders[next]()).default
  if (request !== requestId) return
  catalog = messages
  locale = next
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next
    if (document.title.startsWith('CompWork —')) document.title = 'CompWork — ' + tr('Корпоративный мессенджер')
  }
  if (persist) {
    try { window.localStorage.setItem(storageKey, next) } catch { /* Keep the in-memory preference. */ }
  }
  for (const listener of listeners) listener()
}

export const setLocale = next => applyLocale(next, true)
export const initializeLocale = () => applyLocale(initialLocale(), false).catch(() => applyLocale('ru', false))

export function tr(source, values) {
  const text = Object.hasOwn(catalog, source) ? catalog[source] : source
  if (!values || typeof text !== 'string') return text
  return text.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? String(values[key]) : token)
}
