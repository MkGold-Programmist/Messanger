import { tr } from '../lib/i18n.js'
import { useLocale } from '../lib/useLocale'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { Button, Field, Spinner, inputClass } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import AuthFrame from './AuthFrame'

// Простая оценка: длина, разные типы символов. Сервер всё равно проверит сам.
const passwordScore = (p) => {
  if (!p) return 0
  let s = 0
  if (p.length >= 8) s++
  if (p.length >= 12) s++
  if (/\p{Ll}/u.test(p) && /\p{Lu}/u.test(p)) s++
  if (/\d/.test(p)) s++
  if (/[^\p{L}\d]/u.test(p)) s++
  return Math.min(4, Math.max(1, s - (new Set(p).size < 5 ? 2 : 0)))
}
const LEVELS = ['', 'Слабый', 'Так себе', 'Хороший', 'Надёжный']
const COLORS = ['', 'bg-danger', 'bg-amber-500', 'bg-emerald-500', 'bg-emerald-600']

const ResetPassword = () => {
  useLocale()
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const navigate = useNavigate()
  const [info, setInfo] = useState(null)
  const [bad, setBad] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(null)
  const score = useMemo(() => passwordScore(password), [password])

  useEffect(() => {
    if (token.length < 20) {
      setBad(tr("В ссылке нет кода восстановления."))
      return
    }
    api.get(`/api/auth/reset/check?token=${encodeURIComponent(token)}`).then(setInfo).catch((e) => setBad(e.message))
  }, [token])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (password !== repeat) return setError(tr("Пароли не совпадают"))
    setLoading(true)
    try {
      setDone(await api.post('/api/auth/reset', { token, password }))
    } catch (err) {
      setError(err.message)
      if (err.status === 400 && err.data?.code === 'invalid_reset_link') setBad(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (bad) {
    return (
      <AuthFrame title={tr("Ссылка не работает")} subtitle={tr(bad)}>
        <div className="flex flex-wrap gap-3">
          <Link to="/forgot"><Button className="h-11">{tr("Запросить новую")}</Button></Link>
          <Link to="/login"><Button variant="ghost" className="h-11">{tr("Ко входу")}</Button></Link>
        </div>
      </AuthFrame>
    )
  }
  if (done) {
    return (
      <AuthFrame title={tr("Пароль изменён")} subtitle={tr("Все устройства вышли из аккаунта. Войдите с новым паролем.")}>
        <div className="w-14 h-14 rounded-2xl bg-emerald-500/12 text-emerald-600 grid place-items-center mb-6">
          <Icon name="check" className="w-7 h-7" />
        </div>
        <Button className="w-full h-11" onClick={() => navigate(`/login?login=${encodeURIComponent(done.username)}`, { replace: true })}>
          {tr("Войти")}
        </Button>
      </AuthFrame>
    )
  }
  if (!info) {
    return (
      <div className="h-dvh grid place-items-center bg-bg">
        <Spinner />
      </div>
    )
  }

  return (
    <AuthFrame title={tr("Новый пароль")} subtitle={`${info.display_name} · ${info.email}`}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={tr("Новый пароль")} hint={tr("Не короче 8 символов. Лучше фраза из нескольких слов.")}>
          <div className="relative">
            <input
              className={`${inputClass} pr-11`}
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              autoFocus
              aria-label={tr("Новый пароль")}
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center text-muted hover:text-fg cursor-pointer"
              aria-label={show ? tr("Скрыть пароль") : tr("Показать пароль")}
            >
              <Icon name={show ? 'eyeOff' : 'eye'} className="w-[18px] h-[18px]" />
            </button>
          </div>
        </Field>
        {password && (
          <div aria-live="polite">
            <div className="flex gap-1">
              {[1, 2, 3, 4].map((i) => (
                <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i <= score ? COLORS[score] : 'bg-line'}`} />
              ))}
            </div>
            <p className="text-xs text-muted mt-1.5">{tr("Надёжность:")} {tr(LEVELS[score])}</p>
          </div>
        )}
        <Field label={tr("Повторите пароль")}>
          <input className={inputClass} type={show ? 'text' : 'password'} value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" aria-label={tr("Повторите пароль")} />
        </Field>
        {error && <p className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{tr(error)}</p>}
        <Button type="submit" className="w-full h-11" loading={loading} disabled={password.length < 8 || !repeat}>
          {tr("Сохранить пароль")}
        </Button>
      </form>
    </AuthFrame>
  )
}

export default ResetPassword
