import { tr } from '../lib/i18n.js'
import { useLocale } from '../lib/useLocale'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { api } from '../lib/api'
import { Button, Field, inputClass } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import AuthFrame from './AuthFrame'

// Куда вернуться после входа: только внутренний путь приложения.
const backTo = (state) => (typeof state?.from === 'string' && state.from.startsWith('/') && !state.from.startsWith('//') ? state.from : '/')

const Login = () => {
  useLocale()
  const { acceptAuth } = useApp()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const [ws, setWs] = useState(null)
  const [login, setLogin] = useState(params.get('login') || '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [mfa, setMfa] = useState(null)
  const [code, setCode] = useState('')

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
      const res = await api.post('/api/auth/login', { login, password })
      if (res.mfa_required) {
        setMfa(res.mfa_token)
        return
      }
      acceptAuth(res)
      navigate(backTo(location.state), { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const submitCode = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      acceptAuth(await api.post('/api/auth/login/2fa', { mfa_token: mfa, code }))
      navigate(backTo(location.state), { replace: true })
    } catch (err) {
      setError(err.message)
      if (err.status === 401 && err.data?.code === 'login_expired') setMfa(null)
    } finally {
      setLoading(false)
    }
  }

  if (mfa) {
    return (
      <AuthFrame workspaceName={ws?.name} title={tr("Код подтверждения")} subtitle={tr("Откройте приложение-аутентификатор и введите 6 цифр. Нет телефона — подойдёт резервный код.")}>
        <form onSubmit={submitCode} className="space-y-4" noValidate>
          <input
            className={`${inputClass} h-14 text-center text-2xl font-bold tracking-[0.5em]`}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d-]/g, '').slice(0, 9))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            aria-label={tr("Код из приложения")}
            placeholder="000000"
          />
          {error && <p role="alert" className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{tr(error)}</p>}
          <Button type="submit" className="w-full h-11" loading={loading} disabled={code.replace('-', '').length < 6}>
            {tr("Войти")}
          </Button>
          <button type="button" onClick={() => { setMfa(null); setCode(''); setError('') }} className="w-full text-sm text-muted hover:text-fg cursor-pointer">
            {tr("Другой аккаунт")}
          </button>
        </form>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame workspaceName={ws?.name} title={tr("Вход")} subtitle={tr("Войдите под рабочей учётной записью.")} mode="login">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={tr("Логин или email")}>
          <input className={inputClass} value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoFocus={!login} required placeholder="ivan.petrov" />
        </Field>
        <Field label={tr("Пароль")}>
          <div className="relative">
            <input
              className={`${inputClass} pr-11`}
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder={tr("Введите пароль")}
              autoFocus={!!login}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center text-muted hover:text-fg cursor-pointer"
              aria-pressed={showPassword}
              aria-label={showPassword ? tr("Скрыть пароль") : tr("Показать пароль")}
            >
              <Icon name={showPassword ? 'eyeOff' : 'eye'} className="w-[18px] h-[18px]" />
            </button>
          </div>
        </Field>
        <div className="flex justify-end -mt-1">
          <Link to="/forgot" className="text-sm font-semibold text-accent-ink hover:underline">
            {tr("Забыли пароль?")}
          </Link>
        </div>
        {error && <p role="alert" className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{tr(error)}</p>}
        <Button type="submit" className="w-full h-11" loading={loading} disabled={!login || !password}>
          {tr("Войти")}
        </Button>
      </form>
      {ws?.registration_open !== false && (
        <p className="cw-auth-switch text-sm text-muted mt-6">
          {tr("Есть код приглашения?")}{' '}
          <Link to="/register" className="font-semibold text-accent-ink hover:underline">
            {tr("Создать учётную запись")}
          </Link>
        </p>
      )}
    </AuthFrame>
  )
}

export default Login
