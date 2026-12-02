import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import { AppProvider, useApp } from './context/AppContext'
import { Spinner } from './components/ui/kit'
import Home from './pages/Home'
import Login from './pages/Login'
import Register from './pages/Register'
import Settings from './pages/Settings'
import People from './pages/People'
import Admin from './pages/Admin'

const Protected = ({ children }) => {
  const { user, booting } = useApp()
  if (booting) return null
  return user ? children : <Navigate to="/login" replace />
}

const GuestOnly = ({ children }) => {
  const { user, booting } = useApp()
  if (booting) return null
  return user ? <Navigate to="/" replace /> : children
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
    children: [
      { index: true, element: <Home /> },
      { path: 'c/:chatId', element: <Home /> },
      { path: 'people', element: <People /> },
      { path: 'settings', element: <Settings /> },
      { path: 'admin', element: <AdminOnly><Admin /></AdminOnly> },
    ],
  },
  { path: '/login', element: <GuestOnly><Login /></GuestOnly> },
  { path: '/register', element: <GuestOnly><Register /></GuestOnly> },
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
