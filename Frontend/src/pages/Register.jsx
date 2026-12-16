import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { api } from '../lib/api'
import { Button, Field, inputClass } from '../components/ui/kit'
import AuthFrame from './AuthFrame'
import Icon from '../components/ui/Icon'

const Register = () => {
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
      <AuthFrame workspaceName={ws.name} mode="register" title="Регистрация закрыта" subtitle="Новые учётные записи сейчас создаёт только администратор компании.">
        <Link to="/login" className="font-semibold text-accent-ink hover:underline">Перейти ко входу</Link>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame
      workspaceName={ws?.name}
      mode="register"
      title={setup ? 'Создание компании' : 'Новая учётная запись'}
      subtitle={setup ? 'Вы первый пользователь — станете владельцем и получите код приглашения для коллег.' : form.invite_code && params.get('invite') === form.invite_code ? 'Код из приглашения уже заполнен. Укажите имя, по которому вас узнают коллеги.' : 'Код приглашения выдаёт администратор компании.'}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {setup ? (
          <>
            <Field label="Название компании">
              <input className={inputClass} value={form.workspace_name} onChange={set('workspace_name')} placeholder="ООО «Северный ветер»" autoFocus />
            </Field>
            {ws?.setup_code_required && (
              <Field label="Код настройки сервера" hint="Значение переменной SETUP_CODE на сервере.">
                <input className={inputClass} value={form.setup_code} onChange={set('setup_code')} autoComplete="off" />
              </Field>
            )}
          </>
        ) : (
          <Field label="Код приглашения">
            <input className={`${inputClass} uppercase tracking-[0.2em] font-bold`} value={form.invite_code} onChange={set('invite_code')} placeholder="XXXXXXXXXX" autoComplete="off" autoFocus />
          </Field>
        )}
        <Field label="Имя и фамилия">
          <input className={inputClass} value={form.display_name} onChange={set('display_name')} placeholder="Анна Смирнова" autoComplete="name" />
        </Field>
        <div className="grid sm:grid-cols-2 gap-4 min-w-0">
          <Field label="Логин" hint="Латиница, цифры, «_» и «.»">
            <input className={inputClass} value={form.username} onChange={set('username')} placeholder="anna.smirnova" autoComplete="username" />
          </Field>
          <Field label="Рабочий email" hint={ws?.allowed_email_domain ? `Только @${ws.allowed_email_domain}` : undefined}>
            <input className={inputClass} type="email" value={form.email} onChange={set('email')} placeholder="anna@company.ru" autoComplete="email" />
          </Field>
        </div>
        <Field label="Пароль" hint="Не короче 8 символов.">
          <div className="relative">
            <input className={`${inputClass} pr-11`} type={showPassword ? 'text' : 'password'} value={form.password} onChange={set('password')} autoComplete="new-password" placeholder="Придумайте пароль" aria-label="Пароль" />
            <button type="button" onClick={() => setShowPassword((v) => !v)} className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center text-muted hover:text-fg cursor-pointer" aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'} aria-pressed={showPassword}>
              <Icon name={showPassword ? 'eyeOff' : 'eye'} className="w-[18px] h-[18px]" />
            </button>
          </div>
          <span className="cw-password-progress" aria-hidden="true"><span style={{ width: `${Math.min(form.password.length / 8, 1) * 100}%` }} /></span>
        </Field>
        {error && <p role="alert" className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{error}</p>}
        <Button type="submit" className="w-full h-11" loading={loading}>
          {setup ? 'Создать компанию' : 'Создать учётную запись'}
        </Button>
      </form>
      {!setup && (
        <p className="cw-auth-switch text-sm text-muted mt-6">
          Уже есть учётная запись?{' '}
          <Link to="/login" className="font-semibold text-accent-ink hover:underline">Войти</Link>
        </p>
      )}
    </AuthFrame>
  )
}

export default Register
