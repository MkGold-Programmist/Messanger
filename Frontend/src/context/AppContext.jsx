/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api, tokenStore } from '../lib/api'

const AppContext = createContext(null)

const applyAppearance = (theme = 'system', accent = 'teal') => {
  const root = document.documentElement
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.classList.toggle('dark', dark)
  root.dataset.accent = accent
  try {
    localStorage.setItem('bastion.theme', theme)
    localStorage.setItem('bastion.accent', accent)
  } catch { /* ignore */ }
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#111b25' : '#ffffff'))
}

export const AppProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [workspace, setWorkspace] = useState(null)
  const [booting, setBooting] = useState(true)
  const [toasts, setToasts] = useState([])
  const toastId = useRef(0)

  const toast = useCallback((text, type = 'info') => {
    const id = ++toastId.current
    setToasts((t) => [...t.slice(-2), { id, text, type }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000)
  }, [])

  const acceptAuth = useCallback((data) => {
    tokenStore.set(data.access_token)
    setUser(data.user)
    setWorkspace(data.workspace)
  }, [])

  const logout = useCallback(() => {
    tokenStore.set(null)
    setUser(null)
    setWorkspace(null)
  }, [])

  const refreshMe = useCallback(async () => {
    const data = await api.get('/api/auth/me')
    setUser(data.user)
    setWorkspace(data.workspace)
    return data
  }, [])

  useEffect(() => {
    if (!tokenStore.get()) {
      setBooting(false)
      return
    }
    refreshMe()
      .catch(() => logout())
      .finally(() => setBooting(false))
  }, [refreshMe, logout])

  useEffect(() => {
    const onLogout = () => logout()
    window.addEventListener('bastion:logout', onLogout)
    return () => window.removeEventListener('bastion:logout', onLogout)
  }, [logout])

  // Тема «как в системе» реагирует на смену системной темы на лету.
  useEffect(() => {
    const theme = user?.theme || localStorage.getItem('bastion.theme') || 'system'
    const accent = user?.accent || localStorage.getItem('bastion.accent') || 'teal'
    applyAppearance(theme, accent)
    if (theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyAppearance('system', accent)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [user?.theme, user?.accent])

  const updateProfile = useCallback(async (patch) => {
    const updated = await api.patch('/api/users/me', patch)
    setUser(updated)
    return updated
  }, [])

  const value = useMemo(
    () => ({ user, workspace, setWorkspace, booting, acceptAuth, logout, refreshMe, updateProfile, setUser, toast, isAdmin: user && ['owner', 'admin'].includes(user.role) }),
    [user, workspace, booting, acceptAuth, logout, refreshMe, updateProfile, toast],
  )

  return (
    <AppContext.Provider value={value}>
      {children}
      <div className="fixed z-[100] top-3 left-1/2 -translate-x-1/2 flex flex-col gap-2 w-[min(92vw,380px)] pointer-events-none safe-top" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`animate-pop pointer-events-auto px-4 py-3 rounded-xl text-sm font-medium shadow-[var(--shadow)] border ${
              t.type === 'error' ? 'bg-panel border-danger/40 text-danger' : 'bg-panel border-line text-fg'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  )
}

export const useApp = () => useContext(AppContext)
