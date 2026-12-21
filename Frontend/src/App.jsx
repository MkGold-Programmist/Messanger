import { useLocale } from './lib/useLocale'
import { tr } from './lib/i18n.js'
import { lazy, Suspense, useEffect, useState } from 'react'
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import { AppProvider, useApp } from './context/AppContext'
import { Button, Spinner } from './components/ui/kit'
import Home from './pages/Home'
import Login from './pages/Login'
import Register from './pages/Register'
import Forgot from './pages/Forgot'
import ResetPassword from './pages/ResetPassword'
import NotMe from './pages/NotMe'
import RouteError from './components/layout/RouteError'
import { ROUTES } from './lib/nav'
// Редкие экраны грузятся отдельно — первый запуск чатов быстрее. Загрузчики общие
// с предзагрузкой (lib/nav): код раздела подгружается ещё при наведении на пункт меню.
const ProjectSpace = lazy(() => import('./pages/ProjectSpace'))
const Settings = lazy(ROUTES['/settings'])
const People = lazy(ROUTES['/people'])
const Admin = lazy(ROUTES['/admin'])
const Work = lazy(ROUTES['/work'])
const Tasks = lazy(ROUTES['/tasks'])
const Crm = lazy(ROUTES['/crm'])
const Calendar = lazy(ROUTES['/calendar'])
const Feed = lazy(ROUTES['/feed'])
const Wiki = lazy(ROUTES['/wiki'])

const Page = ({ screen: Screen }) => {
  useLocale()
  return <Suspense fallback={<div className="flex-1 grid place-items-center"><Spinner /></div>}><Screen /></Suspense>
}

// Без входа — на страницу входа, а после входа обратно туда, куда шли
// (например, ссылка на задачу из письма).
const Protected = ({ children }) => {
  const { user, booting } = useApp()
  const location = useLocation()
  if (booting) return null
  const from = location.pathname + location.search + location.hash
  return user ? children : <Navigate to="/login" replace state={from !== '/' ? { from } : undefined} />
}

const GuestOnly = ({ children }) => {
  const { user, booting } = useApp()
  const location = useLocation()
  if (booting) return null
  const from = location.state?.from
  return user ? <Navigate to={typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/'} replace /> : children
}

const AdminOnly = ({ children }) => {
  const { isAdmin } = useApp()
  return isAdmin ? children : <Navigate to="/" replace />
}

const router = createBrowserRouter([
  {
    path: '/',
    element: (
      <Protected>
        <AppShell />
      </Protected>
    ),
    errorElement: <RouteError />,
    children: [
      {
        // Ошибка внутри раздела не роняет всё приложение: боковая панель остаётся.
        errorElement: <RouteError inline />,
        children: [
          { index: true, element: <Page screen={Home} /> },
          { path: 'c/:chatId', element: <Page screen={Home} /> },
          { path: 'spaces/:id', element: <Page screen={ProjectSpace} /> },
          { path: 'work', element: <Page screen={Work} /> },
          { path: 'tasks/:taskId?', element: <Page screen={Tasks} /> },
          { path: 'crm/:dealId?', element: <Page screen={Crm} /> },
          { path: 'calendar', element: <Page screen={Calendar} /> },
          { path: 'feed', element: <Page screen={Feed} /> },
          { path: 'wiki/:pageId?', element: <Page screen={Wiki} /> },
          { path: 'people', element: <Page screen={People} /> },
          { path: 'settings', element: <Page screen={Settings} /> },
          { path: 'admin', element: <AdminOnly><Page screen={Admin} /></AdminOnly> },
        ],
      },
    ],
  },
  { path: '/login', element: <GuestOnly><Login /></GuestOnly>, errorElement: <RouteError /> },
  { path: '/register', element: <GuestOnly><Register /></GuestOnly>, errorElement: <RouteError /> },
  { path: '/forgot', element: <GuestOnly><Forgot /></GuestOnly>, errorElement: <RouteError /> },
  // Без GuestOnly: ссылку из письма могут открыть и в браузере, где уже вошли под другим аккаунтом.
  { path: '/reset', element: <ResetPassword />, errorElement: <RouteError /> },
  { path: '/not-me', element: <NotMe />, errorElement: <RouteError /> },
  { path: '*', element: <Navigate to="/" replace /> },
])

// Сервер после простоя «просыпается» несколько секунд — честно говорим об этом,
// а не держим пустой экран со спиннером.
const BootScreen = () => {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 1500)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="h-dvh grid place-items-center bg-bg">
      <div className="flex flex-col items-center gap-3">
        <Spinner className="w-8 h-8" />
        <p className={`text-sm text-muted transition-opacity duration-500 ${slow ? 'opacity-100' : 'opacity-0'}`} aria-live="polite">
          {slow ? tr("Подключаемся к серверу…") : ''}
        </p>
      </div>
    </div>
  )
}

const Boot = () => {
  const { booting, bootFailed } = useApp()
  useLocale()
  if (booting) return <BootScreen />
  if (bootFailed && !/^\/(login|register|forgot|reset|not-me)\/?$/i.test(window.location.pathname)) {
    return (
      <main className="min-h-dvh grid place-items-center bg-bg text-fg p-6">
        <div className="max-w-sm rounded-2xl border border-line bg-panel p-6 text-center shadow-sm">
          <p role="alert" className="mb-5 font-medium">{tr('Нет связи с сервером. Проверьте подключение.')}</p>
          <Button onClick={() => window.location.reload()}>{tr('Обновить')}</Button>
        </div>
      </main>
    )
  }
  return <RouterProvider router={router} />
}

const App = () => (
  <AppProvider>
    <Boot />
  </AppProvider>
)

export default App
