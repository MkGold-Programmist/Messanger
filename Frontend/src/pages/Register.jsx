import { tr } from '../lib/i18n.js'
import { useLocale } from '../lib/useLocale'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { api } from '../lib/api'
import { Button, Field, inputClass } from '../components/ui/kit'
import AuthFrame from './AuthFrame'
import Icon from '../components/ui/Icon'

const Register = () => {
  useLocale()
  const { acceptAuth } = useApp()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [ws, setWs] = useState(null)
  const [form, setForm] = useState({
    display_name: '',
    username: '',
    email: '',
    password: '',
    invite_code: params.get('invite') || '',
    workspace_name: '',
    setup_code: '',
  })
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  useEffect(() => {
    api.get('/api/workspace/public').then(setWs).catch((e) => setError(e.message))
  }, [])

  const setup = ws?.needs_setup

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const body = { ...form }
      if (!setup) {
        delete body.workspace_name
        delete body.setup_code
      }
      acceptAuth(await api.post('/api/auth/register', body))
      navigate('/', { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (ws && !setup && !ws.registration_open) {
    return (
      <AuthFrame workspaceName={ws.name} mode="register" title={tr("Регистрация закрыта")} subtitle={tr("Новые учётные записи сейчас создаёт только администратор компании.")}>
        <Link to="/login" className="font-semibold text-accent-ink hover:underline">{tr("Перейти ко входу")}</Link>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame
      workspaceName={ws?.name}
      mode="register"
      title={setup ? tr("Создание компании") : tr("Новая учётная запись")}
      subtitle={setup ? tr("Вы первый пользователь — станете владельцем и получите код приглашения для коллег.") : tr("Код приглашения выдаёт администратор компании.")}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {setup ? (
          <>
            <Field label={tr("Название компании")}>
              <input className={inputClass} value={form.workspace_name} onChange={set('workspace_name')} placeholder={tr("ООО «Северный ветер»")} autoFocus />
            </Field>
            {ws?.setup_code_required && (
              <Field label={tr("Код настройки сервера")} hint={tr("Значение переменной SETUP_CODE на сервере.")}>
                <input className={inputClass} value={form.setup_code} onChange={set('setup_code')} autoComplete="off" />
              </Field>
            )}
          </>
        ) : (
          <Field label={tr("Код приглашения")}>
            <input className={`${inputClass} uppercase tracking-[0.2em] font-bold`} value={form.invite_code} onChange={set('invite_code')} placeholder="XXXXXXXXXX" autoComplete="off" autoFocus />
          </Field>
        )}
        <Field label={tr("Имя и фамилия")}>
          <input className={inputClass} value={form.display_name} onChange={set('display_name')} placeholder={tr("Анна Смирнова")} autoComplete="name" />
        </Field>
        <div className="grid sm:grid-cols-2 gap-4 min-w-0">
          <Field label={tr("Логин")} hint={tr("Латиница, цифры, «_» и «.»")}>
            <input className={inputClass} value={form.username} onChange={set('username')} placeholder="anna.smirnova" autoComplete="username" />
          </Field>
          <Field label={tr("Рабочий email")} hint={ws?.allowed_email_domain ? tr('Только @{domain}', { domain: ws.allowed_email_domain }) : undefined}>
            <input className={inputClass} type="email" value={form.email} onChange={set('email')} placeholder="anna@company.ru" autoComplete="email" />
          </Field>
        </div>
        <Field label={tr("Пароль")} hint={tr("Не короче 8 символов.")}>
          <div className="relative">
            <input className={`${inputClass} pr-11`} type={showPassword ? 'text' : 'password'} value={form.password} onChange={set('password')} autoComplete="new-password" placeholder={tr("Придумайте пароль")} aria-label={tr("Пароль")} />
            <button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center text-muted hover:text-fg cursor-pointer" aria-label={showPassword ? tr("Скрыть пароль") : tr("Показать пароль")} aria-pressed={showPassword}>
              <Icon name={showPassword ? 'eyeOff' : 'eye'} className="w-[18px] h-[18px]" />
            </button>
          </div>
          <span className="cw-password-progress" aria-hidden="true"><span style={{ width: `${Math.min(form.password.length / 8, 1) * 100}%` }} /></span>
        </Field>
        {error && <p role="alert" className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{tr(error)}</p>}
        <Button type="submit" className="w-full h-11" loading={loading}>
          {setup ? tr("Создать компанию") : tr("Создать учётную запись")}
        </Button>
      </form>
      {!setup && (
        <p className="cw-auth-switch text-sm text-muted mt-6">
          {tr("Уже есть учётная запись?")}{' '}
          <Link to="/login" className="font-semibold text-accent-ink hover:underline">{tr("Войти")}</Link>
        </p>
      )}
    </AuthFrame>
  )
}

export default Register
