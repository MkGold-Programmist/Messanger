import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useApp } from '../../context/AppContext'
import { ChatsProvider, useChats } from '../../context/ChatsContext'
import { Avatar, Badge, Logo } from '../ui/kit'
import Icon from '../ui/Icon'
import SecureLayer from './SecureLayer'
import CommandPalette from './CommandPalette'
import CatchUp from './CatchUp'
import TwoFactor from './TwoFactor'
import { useWorkCounters } from '../../lib/work'
import { WorkDayButton } from '../work/WorkDay'
import CallLayer from '../chat/CallWindow'
import Digest from './Digest'
import { useFeedUnread } from '../../lib/social'

const NAV = [
  { to: '/', icon: 'chat', label: 'Чаты', end: true, tab: true },
  { to: '/tasks', icon: 'tasks', label: 'Задачи', tab: true },
  { to: '/calendar', icon: 'calendar', label: 'Календарь', tab: true },
  { to: '/crm', icon: 'funnel', label: 'CRM', tab: true },
  { to: '/feed', icon: 'feed', label: 'Лента' },
  { to: '/wiki', icon: 'book', label: 'Знания' },
  { to: '/timeman', icon: 'clock', label: 'Время' },
  { to: '/people', icon: 'users', label: 'Сотрудники' },
  { to: '/settings', icon: 'settings', label: 'Настройки' },
  { to: '/admin', icon: 'shield', label: 'Защита', admin: true },
]

// Число на значке раздела: непрочитанные чаты, новые и просроченные задачи, приглашения.
const useNavBadges = () => {
  const { unreadTotal } = useChats()
  const c = useWorkCounters()
  const feed = useFeedUnread()
  return {
    '/feed': { n: feed },
    '/': { n: unreadTotal },
    '/tasks': { n: c.tasks.new + c.tasks.overdue + c.tasks.review, alert: c.tasks.overdue > 0 },
    '/calendar': { n: c.calendar.invites },
  }
}

const isChatsPath = (path) => path === '/' || path.startsWith('/c/')

const Rail = () => {
  const { user, workspace, isAdmin, updateProfile } = useApp()
  const badges = useNavBadges()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const dark = user?.theme === 'dark' || (user?.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)

  return (
    <nav className="hidden md:flex w-[76px] shrink-0 flex-col items-center gap-1 py-3 bg-panel border-r border-line" aria-label="Разделы">
      <div className="mb-4" title={workspace?.name}>
        <Logo size={42} />
      </div>
      {NAV.filter((n) => !n.admin || isAdmin).map((n) => {
        const active = n.to === '/' ? isChatsPath(pathname) : pathname.startsWith(n.to)
        return (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            title={n.label}
            className={`relative w-full py-2 flex flex-col items-center gap-1 text-[11px] font-semibold transition ${
              active ? 'text-accent-ink' : 'text-muted hover:text-fg'
            }`}
          >
            {active && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-accent" />}
            <Icon name={n.icon} className="w-[22px] h-[22px]" />
            {n.label}
            {badges[n.to]?.n > 0 && (
              <span className="absolute top-0.5 right-1.5">
                <Badge>{badges[n.to].n}</Badge>
              </span>
            )}
          </NavLink>
        )
      })}
      <div className="mt-auto flex flex-col items-center gap-2">
        <WorkDayButton />
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event('bastion:palette'))}
          className="w-10 h-10 rounded-full grid place-items-center text-muted hover:text-fg hover:bg-hover cursor-pointer"
          title="Быстрый переход (Ctrl+K)"
          aria-label="Быстрый переход"
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          onClick={() => updateProfile({ theme: dark ? 'light' : 'dark' })}
          className="w-10 h-10 rounded-full grid place-items-center text-muted hover:text-fg hover:bg-hover cursor-pointer"
          title={dark ? 'Светлая тема' : 'Тёмная тема'}
          aria-label="Сменить тему"
        >
          <Icon name={dark ? 'sun' : 'moon'} />
        </button>
        <button type="button" onClick={() => navigate('/settings')} className="cursor-pointer" aria-label="Мой профиль">
          <Avatar src={user?.avatar} name={user?.display_name} id={user?.id} size={40} online />
        </button>
      </div>
    </nav>
  )
}

const BottomTabs = () => {
  const { isAdmin } = useApp()
  const badges = useNavBadges()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [more, setMore] = useState(false)
  if (pathname.startsWith('/c/')) return null
  const extra = NAV.filter((n) => !n.tab && (!n.admin || isAdmin))
  const moreActive = extra.some((n) => pathname.startsWith(n.to))
  const tabCls = (active) => `relative flex-1 flex flex-col items-center gap-0.5 pt-2 pb-1.5 text-[11px] font-semibold ${active ? 'text-accent-ink' : 'text-muted'}`
  return (
    <>
      <nav className="md:hidden flex shrink-0 bg-panel/95 backdrop-blur border-t border-line safe-bottom" aria-label="Разделы">
        {NAV.filter((n) => n.tab).map((n) => {
          const active = n.to === '/' ? isChatsPath(pathname) : pathname.startsWith(n.to)
          return (
            <NavLink key={n.to} to={n.to} end={n.end} className={tabCls(active)}>
              <Icon name={n.icon} className="w-6 h-6" />
              {n.label}
              {badges[n.to]?.n > 0 && (
                <span className="absolute top-1 left-1/2 ml-1.5">
                  <Badge>{badges[n.to].n}</Badge>
                </span>
              )}
            </NavLink>
          )
        })}
        <button type="button" onClick={() => setMore(true)} className={`${tabCls(moreActive)} cursor-pointer`} aria-haspopup="dialog">
          <Icon name="grid" className="w-6 h-6" />
          Ещё
          {extra.some((n) => badges[n.to]?.n > 0) && <span className="absolute top-1.5 left-1/2 ml-2 w-2.5 h-2.5 rounded-full bg-accent" />}
        </button>
      </nav>
      {more && (
        <div className="md:hidden fixed inset-0 z-[80] flex items-end" role="dialog" aria-modal="true" aria-label="Другие разделы">
          <div className="absolute inset-0 bg-black/45 animate-fade" onClick={() => setMore(false)} />
          <div className="relative w-full bg-panel rounded-t-2xl p-3 pb-4 animate-sheet safe-bottom">
            <div className="w-10 h-1 rounded-full bg-line mx-auto mb-3" />
            <div className="grid grid-cols-4 gap-2">
              {extra.map((n) => (
                <button
                  key={n.to}
                  type="button"
                  onClick={() => {
                    setMore(false)
                    navigate(n.to)
                  }}
                  className={`flex flex-col items-center gap-1.5 py-3 rounded-2xl text-[12px] font-semibold cursor-pointer ${pathname.startsWith(n.to) ? 'bg-accent-soft text-accent-ink' : 'hover:bg-hover'}`}
                >
                  <span className="relative">
                    <Icon name={n.icon} className="w-6 h-6" />
                    {badges[n.to]?.n > 0 && <span className="absolute -top-1.5 -right-3"><Badge>{badges[n.to].n}</Badge></span>}
                  </span>
                  {n.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// Политика компании требует 2FA, а у сотрудника её нет — работа доступна только после настройки.
const Require2fa = () => {
  const { user, workspace, logout } = useApp()
  if (!workspace?.require_2fa || user?.totp_enabled) return null
  return (
    <div className="fixed inset-0 z-[99] bg-bg/95 backdrop-blur grid place-items-center p-4" role="dialog" aria-modal="true" aria-label="Нужна двухэтапная проверка">
      <div className="w-full max-w-lg bg-panel rounded-3xl border border-line shadow-[var(--shadow)] p-6 animate-pop">
        <p className="font-display font-bold text-xl">Защитите аккаунт</p>
        <p className="text-sm text-muted mt-1 mb-5">Политика «{workspace.name}» требует двухэтапную проверку. Это займёт минуту.</p>
        <TwoFactor forced />
        <button type="button" onClick={logout} className="mt-5 text-sm text-muted hover:text-fg cursor-pointer">Выйти из аккаунта</button>
      </div>
    </div>
  )
}

// Действия палитры, которые живут в списке чатов (создание группы/канала и т.п.).
const paletteAction = (action) => {
  if (window.location.pathname !== '/' && !window.location.pathname.startsWith('/c/')) {
    window.history.pushState({}, '', '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  setTimeout(() => window.dispatchEvent(new CustomEvent('bastion:action', { detail: action })), 60)
}

const AppShell = () => (
  <ChatsProvider>
    <div className="h-dvh w-full flex flex-col md:flex-row overflow-hidden bg-bg">
      <Rail />
      <main className="flex-1 min-h-0 min-w-0 flex">
        <Outlet />
      </main>
      <BottomTabs />
    </div>
    <SecureLayer />
    <CommandPalette onAction={paletteAction} />
    <Require2fa />
    <CatchUp />
    <Digest />
    <CallLayer />
  </ChatsProvider>
)

export default AppShell
