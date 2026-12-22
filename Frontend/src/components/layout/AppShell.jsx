import { updateStudio, useStudio } from '../../lib/studio'
import { tr } from '../../lib/i18n.js'
import { themeGlyph } from '../../lib/styles'
import TabArt from '../ui/TabArt'
import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useLocale } from '../../lib/useLocale'
import { useApp } from '../../context/AppContext'
import { ChatsProvider, useChats } from '../../context/ChatsContext'
import { Avatar, Badge, Button, Logo, Modal } from '../ui/kit'
import Icon from '../ui/Icon'
import SecureLayer from './SecureLayer'
import PaletteHost from './PaletteHost'
import CatchUp from './CatchUp'
import TwoFactor from './TwoFactor'
import { useWorkCounters } from '../../lib/work'
import { revealAppearance, navigateSmooth, prefetchAllRoutes, prefetchRoute, useNavClick } from '../../lib/nav'
import CallHost from '../chat/CallHost'
import Digest from './Digest'
import ProductivityHub from './ProductivityHub'
import { useFeedUnread } from '../../lib/social'
import { useStoryLayer } from '../../lib/stories'

// Просмотрщик историй грузится, только когда его впервые открыли.
const StoryLayerLazy = lazy(() => import('../social/Stories').then((m) => ({ default: m.StoryLayer })))
const StoriesHost = () => {
  const { viewer, composer } = useStoryLayer()
  if (!viewer && !composer) return null
  return (
    <Suspense fallback={null}>
      <StoryLayerLazy />
    </Suspense>
  )
}

const NAV = [
  { to: '/', icon: 'chats', get label() { return tr('Чаты') }, end: true, tab: true },
  // «Работа» объединяет «Сегодня», задачи и CRM: одна вкладка вместо двух.
  { to: '/work', icon: 'briefcase', get label() { return tr('Работа') }, tab: true, also: ['/tasks', '/crm'] },
  { to: '/calendar', icon: 'calendar', get label() { return tr('Календарь') }, tab: true },
  { to: '/feed', icon: 'feed', get label() { return tr('Лента') }, tab: true },
  { to: '/wiki', icon: 'book', get label() { return tr('Знания') } },
  { to: '/people', icon: 'users', get label() { return tr('Сотрудники') } },
  { to: '/settings', icon: 'settings', get label() { return tr('Настройки') } },
  { to: '/admin', icon: 'shield', get label() { return tr('Защита') }, admin: true },
]

// Число на значке раздела: непрочитанные чаты, новые и просроченные задачи, приглашения.
const useNavBadges = () => {
  const { unreadTotal } = useChats()
  const c = useWorkCounters()
  const feed = useFeedUnread()
  return {
    '/feed': { n: feed },
    '/': { n: unreadTotal },
    '/work': {
      n: c.tasks.new + c.tasks.overdue + c.tasks.review + (c.commitments?.overdue || 0),
      alert: c.tasks.overdue + (c.commitments?.overdue || 0) > 0,
    },
    '/calendar': { n: c.calendar.invites },
  }
}

const isChatsPath = (path) => path === '/' || path.startsWith('/c/')
const isActive = (n, path) => (n.to === '/' ? isChatsPath(path) : [n.to, ...(n.also || [])].some((p) => path.startsWith(p)))

const Rail = () => {
  const { wideRail } = useStudio()
  useLocale()
  const { user, workspace, isAdmin, updateProfile, toast } = useApp()
  useEffect(() => prefetchAllRoutes(isAdmin), [isAdmin])
  const badges = useNavBadges()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const navClick = useNavClick()
  const dark = user?.theme === 'dark' || (user?.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)

  return (
    <nav data-wide={wideRail} className="hidden md:flex w-[76px] lg:w-[84px] shrink-0 flex-col items-center gap-0.5 py-3 cw-navigation glass-rail text-rail-muted border-r border-rail-line overflow-y-auto no-scrollbar" aria-label={tr("Разделы")}>
      <div className="cw-rail-brand mb-3 shrink-0" title={workspace?.name}>
        <Logo size={38} tone="rail" />
        <span>{workspace?.name || 'CompWork'}</span>
      </div>
      <button type="button" className="cw-rail-resize" aria-pressed={wideRail}
        title={wideRail ? tr("Свернуть") : tr("Развернуть")}
        aria-label={wideRail ? tr("Свернуть") : tr("Развернуть")}
        onClick={() => updateStudio({ wideRail: !wideRail })}>
        <Icon name="back" className={wideRail ? 'size-4' : 'size-4 rotate-180'} />
        <span>{tr("Свернуть")}</span>
      </button>
      {NAV.filter((n) => !n.admin || isAdmin).map((n) => {
        const active = isActive(n, pathname)
        return (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            viewTransition
            onClick={(e) => navClick(e, n.to)}
            onPointerEnter={() => prefetchRoute(n.to)}
            onFocus={() => prefetchRoute(n.to)}
            title={n.label}
            data-active={active}
            className={`group relative w-full shrink-0 py-1 flex flex-col items-center gap-0.5 text-[11px] font-semibold transition-colors ${active ? 'text-rail-fg' : 'hover:text-rail-fg'}`}
          >
            {/* Подсветка активного раздела «переезжает» к новому значку через View Transitions — без JS-анимаций. */}
            {active && <span className="absolute left-0 top-1 h-10 w-[3px] rounded-r-full bg-rail-mark [view-transition-name:rail-mark]" />}
            <span className="relative w-12 h-10 grid place-items-center">
              {active && <span className="nav-lens absolute inset-0 rounded-[15px] [view-transition-name:rail-pill]" />}
              {!active && <span className="absolute inset-0 rounded-xl group-hover:bg-rail-hover transition-colors" />}
              <TabArt name={themeGlyph(user?.design, n.icon)} className="relative size-[26px]" />
            </span>
            <span className="cw-rail-label">{n.label}</span>
            {badges[n.to]?.n > 0 && (
              <span className="absolute top-0 right-2 ring-2 ring-rail rounded-full">
                <Badge className="!bg-rail-badge-bg !text-rail-badge-fg">{badges[n.to].n}</Badge>
              </span>
            )}
          </NavLink>
        )
      })}
      <div className="cw-rail-tools mt-auto pt-2 flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event('bastion:palette'))}
          className="w-10 h-10 rounded-xl grid place-items-center hover:text-rail-fg hover:bg-rail-hover cursor-pointer"
          title={tr("Быстрый переход (Ctrl+K)")}
          aria-label={tr("Быстрый переход")}
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          onClick={(e) => revealAppearance(e.currentTarget, () => updateProfile({ theme: dark ? 'light' : 'dark' }).catch((err) => toast(err.message, 'error')))}
          className="w-10 h-10 rounded-xl grid place-items-center hover:text-rail-fg hover:bg-rail-hover cursor-pointer"
          title={dark ? tr("Светлая тема") : tr("Тёмная тема")}
          aria-label={tr("Сменить тему")}
        >
          <TabArt className="size-6" name={dark ? 'sun' : 'moon'} />
        </button>
        <button type="button" onClick={() => navigate('/settings')} className="cursor-pointer rounded-full ring-2 ring-white/10 hover:ring-white/30 transition" aria-label={tr("Мой профиль")}>
          <Avatar src={user?.avatar} name={user?.display_name} id={user?.id} size={38} online />
        </button>
      </div>
    </nav>
  )
}

const BottomTabs = () => {
  useLocale()
  const { isAdmin, user } = useApp()
  const badges = useNavBadges()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const navClick = useNavClick()
  const [more, setMore] = useState(false)
  useEffect(() => {
    if (!more) return
    const desktop = window.matchMedia('(min-width: 768px)')
    const close = () => { if (desktop.matches) setMore(false) }
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [more])
  if (pathname.startsWith('/c/')) return null
  const extra = NAV.filter((n) => !n.tab && (!n.admin || isAdmin))
  const moreActive = extra.some((n) => isActive(n, pathname))
  const tabCls = (active) => `relative flex-1 flex flex-col items-center gap-0.5 pt-1.5 pb-1.5 text-[11px] font-semibold transition-colors ${active ? 'text-fg' : 'text-muted'}`
  return (
    <>
      <nav className="cw-navigation glass-tabs md:hidden flex shrink-0 safe-bottom" aria-label={tr("Разделы")}>
        {NAV.filter((n) => n.tab).map((n) => {
          const active = isActive(n, pathname)
          return (
            <NavLink key={n.to} to={n.to} end={n.end} viewTransition onClick={(e) => navClick(e, n.to)} onTouchStart={() => prefetchRoute(n.to)} data-active={active} className={tabCls(active)}>
              <span className="relative w-14 h-8 grid place-items-center">
                {active && <span className="nav-lens absolute inset-0 rounded-full [view-transition-name:tab-pill]" />}
                <TabArt name={themeGlyph(user?.design, n.icon)} className="relative size-6" />
              </span>
              {n.label}
              {badges[n.to]?.n > 0 && (
                <span className="absolute top-0.5 left-1/2 ml-2.5 ring-2 ring-panel rounded-full">
                  <Badge>{badges[n.to].n}</Badge>
                </span>
              )}
            </NavLink>
          )
        })}
        <button type="button" onClick={() => setMore(true)} onTouchStart={() => extra.forEach((n) => prefetchRoute(n.to))} data-active={moreActive} className={`${tabCls(moreActive)} cursor-pointer`} aria-haspopup="dialog">
          <span className="relative w-14 h-8 grid place-items-center">
            {moreActive && <span className="nav-lens absolute inset-0 rounded-full [view-transition-name:tab-pill]" />}
            <TabArt name="grid" className="relative size-6" />
          </span>
          {tr("Ещё")}
          {extra.some((n) => badges[n.to]?.n > 0) && <span className="absolute top-1.5 left-1/2 ml-2 w-2.5 h-2.5 rounded-full bg-accent" />}
        </button>
      </nav>
      <Modal open={more} onClose={() => setMore(false)} title={tr("Другие разделы")}>
            <div className="cw-more-grid grid grid-cols-3 gap-2">
              {extra.map((n) => (
                <button
                  key={n.to}
                  type="button"
                  onClick={() => {
                    setMore(false)
                    if (!pathname.startsWith(n.to)) navigateSmooth(navigate, n.to)
                  }}
                  className={`flex flex-col items-center gap-1.5 py-3 rounded-2xl text-[12px] font-semibold cursor-pointer ${pathname.startsWith(n.to) ? 'bg-accent-soft text-accent-ink' : 'hover:bg-hover'}`}
                >
                  <span className="relative">
                    <TabArt name={themeGlyph(user?.design, n.icon)} className="size-6" />
                    {badges[n.to]?.n > 0 && <span className="absolute -top-1.5 -right-3"><Badge>{badges[n.to].n}</Badge></span>}
                  </span>
                  {n.label}
                </button>
              ))}
            </div>
      </Modal>
    </>
  )
}

// Политика компании требует 2FA, а у сотрудника её нет — работа доступна только после настройки.
const Require2fa = () => {
  const { workspace, logout } = useApp()
  return (
    <div className="fixed inset-0 z-[99] bg-bg overflow-y-auto grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={tr("Нужна двухэтапная проверка")}>
      <div className="w-full max-w-lg bg-panel rounded-3xl border border-line shadow-[var(--shadow)] p-6 animate-pop">
        <p className="font-display font-bold text-xl">{tr("Защитите аккаунт")}</p>
        <p className="text-sm text-muted mt-1 mb-5">{tr("Политика «")}{workspace.name}{tr("» требует двухэтапную проверку. Это займёт минуту.")}</p>
        <TwoFactor forced />
        <button type="button" onClick={logout} className="mt-5 text-sm text-muted hover:text-fg cursor-pointer">{tr("Выйти из аккаунта")}</button>
      </div>
    </div>
  )
}

// Действия палитры, которые живут в списке чатов (создание группы/канала и т.п.).
const paletteAction = (action) => {
  if (window.location.pathname !== '/' && (!window.location.pathname.startsWith('/c/') || ['deals', 'mentions', 'drafts'].includes(action))) {
    window.history.pushState({}, '', '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  setTimeout(() => window.dispatchEvent(new CustomEvent('bastion:action', { detail: action })), 60)
}

const welcomeCopy = {
  ru: {
    title: 'Добро пожаловать в CompWork!',
    role: 'Разработчик мессенджера',
    group: 'Студент группы 1-260301ра',
    faculty: 'Представитель факультета цифровых технологий',
    action: 'Перейти в мессенджер',
  },
  en: {
    title: 'Welcome to CompWork!',
    role: 'Messenger developer',
    group: 'Student in group 1-260301ра',
    faculty: 'Representative of the Faculty of Digital Technologies',
    action: 'Open messenger',
  },
  tg: {
    title: 'Хуш омадед ба CompWork!',
    role: 'Таҳиягари паёмрасон',
    group: 'Донишҷӯи гурӯҳи 1-260301ра',
    faculty: 'Намояндаи факултети технологияҳои рақамӣ',
    action: 'Ба паёмрасон гузаштан',
  },
}

// Состояние живёт до выхода из приложения и сохраняется при смене чата.
const DeveloperWelcome = () => {
  const copy = welcomeCopy[useLocale()] ?? welcomeCopy.ru
  const [open, setOpen] = useState(true)
  const dismiss = () => setOpen(false)

  return (
    <Modal open={open} onClose={dismiss} title={copy.title}>
      <div className="relative isolate my-3 overflow-hidden rounded-2xl border border-line bg-panel px-4 py-6 text-center">
        <div aria-hidden="true" className="absolute inset-x-0 top-0 -z-10 h-28 bg-linear-to-b from-accent/15 to-transparent" />
        <div aria-hidden="true" className="select-grad mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-accent text-2xl font-bold text-accent-fg shadow-sm">
          НП
        </div>
        <p className="text-xs font-semibold text-accent">{copy.role}</p>
        <h3 className="mt-1 text-2xl font-bold tracking-tight text-fg" lang="ru">Нурматов Парвиз</h3>
        <p className="mt-3 text-sm font-medium text-fg">{copy.group}</p>
        <p className="mx-auto mt-1 max-w-64 text-balance text-sm text-muted">{copy.faculty}</p>
      </div>
      <Button type="button" className="w-full" onClick={dismiss}>{copy.action}</Button>
    </Modal>
  )
}

const Workspace = () => (
  <ChatsProvider>
    <div className="h-dvh w-full flex flex-col md:flex-row overflow-hidden bg-bg">
      <Rail />
      <main className="flex-1 min-h-0 min-w-0 flex main-pane">
        <Outlet />
      </main>
      <BottomTabs />
    </div>
    <SecureLayer />
    <PaletteHost onAction={paletteAction} />
    <CatchUp />
    <Digest />
    <ProductivityHub />
    <CallHost />
    <StoriesHost />
  </ChatsProvider>
)

export default function AppShell() {
  const { user, workspace } = useApp()
  if (workspace?.require_2fa && !user?.totp_enabled) return <Require2fa />
  return (
    <>
      <Workspace />
      <DeveloperWelcome key={user.id} />
    </>
  )
}
