import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useApp } from '../../context/AppContext'
import { ChatsProvider, useChats } from '../../context/ChatsContext'
import { Avatar, Badge } from '../ui/kit'
import Icon from '../ui/Icon'
import SecureLayer from './SecureLayer'

const NAV = [
  { to: '/', icon: 'chat', label: 'Чаты', end: true },
  { to: '/people', icon: 'users', label: 'Сотрудники' },
  { to: '/settings', icon: 'settings', label: 'Настройки' },
  { to: '/admin', icon: 'shield', label: 'Защита', admin: true },
]

const isChatsPath = (path) => path === '/' || path.startsWith('/c/')

const Rail = () => {
  const { user, workspace, isAdmin, updateProfile } = useApp()
  const { unreadTotal } = useChats()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const dark = document.documentElement.classList.contains('dark')

  return (
    <nav className="hidden md:flex w-[72px] shrink-0 flex-col items-center gap-1 py-3 bg-panel border-r border-line" aria-label="Разделы">
      <div
        className="w-11 h-11 mb-3 rounded-2xl bg-accent text-accent-fg grid place-items-center font-extrabold text-lg"
        title={workspace?.name}
      >
        {(workspace?.name || 'B')[0].toUpperCase()}
      </div>
      {NAV.filter((n) => !n.admin || isAdmin).map((n) => {
        const active = n.to === '/' ? isChatsPath(pathname) : pathname.startsWith(n.to)
        return (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            title={n.label}
            className={`relative w-14 py-2 rounded-xl flex flex-col items-center gap-1 text-[10.5px] font-semibold transition ${
              active ? 'text-accent bg-accent/10' : 'text-muted hover:text-fg hover:bg-hover'
            }`}
          >
            <Icon name={n.icon} className="w-[22px] h-[22px]" />
            {n.label}
            {n.to === '/' && unreadTotal > 0 && (
              <span className="absolute top-0.5 right-1.5">
                <Badge>{unreadTotal}</Badge>
              </span>
            )}
          </NavLink>
        )
      })}
      <div className="mt-auto flex flex-col items-center gap-3">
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
  const { unreadTotal } = useChats()
  const { pathname } = useLocation()
  if (pathname.startsWith('/c/')) return null
  return (
    <nav className="md:hidden flex shrink-0 bg-panel/95 backdrop-blur border-t border-line safe-bottom" aria-label="Разделы">
      {NAV.filter((n) => !n.admin || isAdmin).map((n) => {
        const active = n.to === '/' ? isChatsPath(pathname) : pathname.startsWith(n.to)
        return (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={`relative flex-1 flex flex-col items-center gap-0.5 pt-2 pb-1.5 text-[11px] font-semibold ${active ? 'text-accent' : 'text-muted'}`}
          >
            <Icon name={n.icon} className="w-6 h-6" />
            {n.label}
            {n.to === '/' && unreadTotal > 0 && (
              <span className="absolute top-1 left-1/2 ml-1.5">
                <Badge>{unreadTotal}</Badge>
              </span>
            )}
          </NavLink>
        )
      })}
    </nav>
  )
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
  </ChatsProvider>
)

export default AppShell
