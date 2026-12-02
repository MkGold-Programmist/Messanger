import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { api } from '../lib/api'
import { Button, Field, inputClass } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import AuthFrame from './AuthFrame'

const Login = () => {
  const { acceptAuth } = useApp()
  const navigate = useNavigate()
  const [ws, setWs] = useState(null)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.get('/api/workspace/public').then((data) => {
      setWs(data)
      if (data.needs_setup) navigate('/register', { replace: true })
    }).catch((e) => setError(e.message))
  }, [navigate])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      acceptAuth(await api.post('/api/auth/login', { login, password }))
      navigate('/', { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthFrame workspaceName={ws?.name} title="Вход" subtitle="Войдите под рабочей учётной записью.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Логин или email">
          <input className={inputClass} value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoFocus required placeholder="ivan.petrov" />
        </Field>
        <Field label="Пароль">
          <div className="relative">
            <input
              className={`${inputClass} pr-11`}
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center text-muted hover:text-fg cursor-pointer"
              aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
            >
              <Icon name={showPassword ? 'eyeOff' : 'eye'} className="w-[18px] h-[18px]" />
            </button>
          </div>
        </Field>
        {error && <p className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{error}</p>}
        <Button type="submit" className="w-full h-11" loading={loading} disabled={!login || !password}>
          Войти
        </Button>
      </form>
      {ws?.registration_open !== false && (
        <p className="text-sm text-muted mt-6">
          Есть код приглашения?{' '}
          <Link to="/register" className="font-semibold text-accent-ink hover:underline">
            Создать учётную запись
          </Link>
        </p>
      )}
    </AuthFrame>
  )
}

export default Login
