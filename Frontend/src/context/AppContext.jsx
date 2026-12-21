import Icon from '../components/ui/Icon'
/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { clearOutbox, setOutboxOwner } from '../lib/outbox'
import { clearChatCache } from '../lib/chatCache'
import { api, refreshSession, tokenStore } from '../lib/api'
import { disablePush } from '../lib/push'
import { wipeDeviceKey } from '../lib/e2e'
import { applyStyle } from '../lib/styles'
import { applyAccent } from '../lib/accent'

import { setLocale } from '../lib/i18n.js'

const AppContext = createContext(null)

const applyAppearance = (theme = 'system') => {
  const root = document.documentElement
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.classList.toggle('dark', dark)
  try {
    localStorage.setItem('bastion.theme', theme)
  } catch { /* ignore */ }
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#0b0b0c' : '#ffffff'))
}

export const AppProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [workspace, setWorkspace] = useState(null)
  const [booting, setBooting] = useState(true)
  const [bootFailed, setBootFailed] = useState(false)
  const [toasts, setToasts] = useState([])
  const toastId = useRef(0)

  const toast = useCallback((text, type = 'info') => {
    const id = ++toastId.current
    setToasts((t) => [...t.slice(-2), { id, text, type }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000)
  }, [])

  const acceptAuth = useCallback((data) => {
    tokenStore.set(data.access_token)
    setOutboxOwner(data.user?.id)
    setUser(data.user)
    setWorkspace(data.workspace)
  }, [])

  // Сеанс истёк или завершён с другого устройства — просто показываем вход.
  const dropSession = useCallback(() => {
    clearChatCache()
    tokenStore.set(null)
    setOutboxOwner(null)
    setUser(null)
    setWorkspace(null)
  }, [])

  // Выход по кнопке: отписываем устройство от push, закрываем сеанс на сервере и
  // перезагружаем страницу, чтобы в памяти вкладки не осталось переписки.
  const logout = useCallback(async () => {
    await disablePush().catch(() => {})
    await wipeDeviceKey() // ключи секретных чатов этого устройства уничтожаются
    clearOutbox()
    setOutboxOwner(null)
    await api.post('/api/auth/logout').catch(() => {})
    tokenStore.set(null)
    window.location.replace('/login')
  }, [])

  const refreshMe = useCallback(async () => {
    const data = await api.get('/api/auth/me')
    setUser(data.user)
    setWorkspace(data.workspace)
    return data
  }, [])

  // Старт: восстанавливаем сеанс по httpOnly-cookie.
  useEffect(() => {
    let active = true
    refreshSession()
      .then((data) => { if (active) acceptAuth(data) })
      .catch((error) => {
        if (!active) return
        if (error.status === 401) dropSession()
        else setBootFailed(true)
      })
      .finally(() => { if (active) setBooting(false) })
    return () => { active = false }
  }, [acceptAuth, dropSession])

  // Продлеваем access-токен заранее, чтобы запросы не упирались в 401.
  const sessionUserId = user?.id
  useEffect(() => {
    if (!sessionUserId) return
    const id = setInterval(() => refreshSession().catch(() => {}), 12 * 60 * 1000)
    return () => clearInterval(id)
  }, [sessionUserId])

  useEffect(() => {
    const onLogout = () => dropSession()
    window.addEventListener('bastion:logout', onLogout)
    return () => window.removeEventListener('bastion:logout', onLogout)
  }, [dropSession])

  // Тема «как в системе» реагирует на смену системной темы на лету.
  useEffect(() => {
    let theme = user?.theme || 'system'
    if (!user?.theme) {
      try { theme = localStorage.getItem('bastion.theme') || 'system' } catch { /* private mode */ }
    }
    applyAppearance(theme)
    if (theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyAppearance('system')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [user?.theme])

  // Цвет мессенджера: из профиля (на всех устройствах один), до входа — из памяти устройства.
  const language = user?.language
  useEffect(() => {
    if (language) setLocale(language).catch(() => {})
  }, [language])

  const design = user?.design
  const messageFont = user?.message_font
  const messageSize = user?.message_size
  useEffect(() => { applyStyle({ design, message_font: messageFont, message_size: messageSize }) }, [design, messageFont, messageSize])
  const accent = user?.accent
  useEffect(() => {
    if (accent !== undefined) applyAccent(accent)
  }, [accent])

  // Оформление и статус применяются сразу, не дожидаясь сервера (холодный старт
  // serverless-функции может занимать секунду). При ошибке — откат.
  const updateProfile = useCallback(async (patch) => {
    const instant = ['theme', 'accent', 'wallpaper', 'show_last_seen', 'status_text', 'status_emoji']
    const optimistic = Object.fromEntries(Object.entries(patch).filter(([k]) => instant.includes(k)))
    let previous = null
    if (Object.keys(optimistic).length) {
      setUser((u) => {
        previous = u
        return { ...u, ...optimistic }
      })
      if (optimistic.theme) applyAppearance(optimistic.theme)
      if (optimistic.accent) applyAccent(optimistic.accent)
    }
    try {
      const updated = await api.patch('/api/users/me', patch)
      setUser(updated)
      return updated
    } catch (e) {
      if (previous) {
        setUser(previous)
        applyAppearance(previous.theme)
        applyAccent(previous.accent)
      }
      throw e
    }
  }, [])

  const value = useMemo(
    () => ({ user, workspace, setWorkspace, booting, bootFailed, acceptAuth, logout, refreshMe, updateProfile, setUser, toast, isAdmin: user && ['owner', 'admin'].includes(user.role) }),
    [user, workspace, booting, bootFailed, acceptAuth, logout, refreshMe, updateProfile, toast],
  )

  return (
    <AppContext.Provider value={value}>
      {children}
      <div className="fixed z-[100] top-3 left-1/2 -translate-x-1/2 flex flex-col gap-2 w-[min(92vw,380px)] pointer-events-none safe-top" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            data-feedback={t.type}
            className={`animate-pop pointer-events-auto px-4 py-3 rounded-xl text-sm font-medium shadow-[var(--shadow)] border ${
              t.type === 'error' ? 'bg-panel border-danger/40 text-danger' : 'bg-panel border-line text-fg'
            }`}
          >
            {t.type === 'success' && <span className="cw-confirm" aria-hidden="true"><Icon name="check" className="size-4" /></span>}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  )
}

export const useApp = () => useContext(AppContext)
