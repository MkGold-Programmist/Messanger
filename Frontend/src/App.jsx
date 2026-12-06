import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import { AppProvider, useApp } from './context/AppContext'
import { Spinner } from './components/ui/kit'
import Home from './pages/Home'
import Login from './pages/Login'
import Register from './pages/Register'
import Forgot from './pages/Forgot'
import ResetPassword from './pages/ResetPassword'
import RouteError from './components/layout/RouteError'
import { ROUTES } from './lib/nav'
// Редкие экраны грузятся отдельно — первый запуск чатов быстрее. Загрузчики общие
// с предзагрузкой (lib/nav): код раздела подгружается ещё при наведении на пункт меню.
const Settings = lazy(ROUTES['/settings'])
const People = lazy(ROUTES['/people'])
const Admin = lazy(ROUTES['/admin'])
const Tasks = lazy(ROUTES['/tasks'])
const Crm = lazy(ROUTES['/crm'])
const Calendar = lazy(ROUTES['/calendar'])
const Timeman = lazy(ROUTES['/timeman'])
const Feed = lazy(ROUTES['/feed'])
const Wiki = lazy(ROUTES['/wiki'])
const Kiosk = lazy(() => import('./pages/Kiosk'))

const Page = ({ children }) => (
  <Suspense fallback={<div className="flex-1 grid place-items-center"><Spinner /></div>}>{children}</Suspense>
)

// Без входа — на страницу входа, а после входа обратно туда, куда шли
// (например, ссылка из QR-кода на входе в офис).
const Protected = ({ children }) => {
  const { user, booting } = useApp()
  const location = useLocation()
  if (booting) return null
  const from = location.pathname + location.search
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
          { index: true, element: <Home /> },
          { path: 'c/:chatId', element: <Home /> },
          { path: 'tasks/:taskId?', element: <Page><Tasks /></Page> },
          { path: 'crm/:dealId?', element: <Page><Crm /></Page> },
          { path: 'calendar', element: <Page><Calendar /></Page> },
          { path: 'timeman', element: <Page><Timeman /></Page> },
          { path: 'feed', element: <Page><Feed /></Page> },
          { path: 'wiki/:pageId?', element: <Page><Wiki /></Page> },
          { path: 'people', element: <Page><People /></Page> },
          { path: 'settings', element: <Page><Settings /></Page> },
          { path: 'admin', element: <AdminOnly><Page><Admin /></Page></AdminOnly> },
        ],
      },
    ],
  },
  // Экран у входа в офис: открывается по секретной ссылке, без входа в аккаунт.
  { path: '/kiosk/:key', element: <Page><Kiosk /></Page>, errorElement: <RouteError /> },
  { path: '/login', element: <GuestOnly><Login /></GuestOnly>, errorElement: <RouteError /> },
  { path: '/register', element: <GuestOnly><Register /></GuestOnly>, errorElement: <RouteError /> },
  { path: '/forgot', element: <GuestOnly><Forgot /></GuestOnly>, errorElement: <RouteError /> },
  // Без GuestOnly: ссылку из письма могут открыть и в браузере, где уже вошли под другим аккаунтом.
  { path: '/reset', element: <ResetPassword />, errorElement: <RouteError /> },
  { path: '*', element: <Navigate to="/" replace /> },
])

const Boot = () => {
  const { booting } = useApp()
  if (booting) {
    return (
      <div className="h-dvh grid place-items-center bg-bg">
        <Spinner className="w-8 h-8" />
      </div>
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
