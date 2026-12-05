import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { Button, Field, inputClass } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import AuthFrame from './AuthFrame'

// «Забыли пароль?» — ответ всегда одинаковый, чтобы по нему нельзя было узнать, кто работает в компании.
const Forgot = () => {
  const [ws, setWs] = useState(null)
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.get('/api/workspace/public').then(setWs).catch(() => {})
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      setSent(await api.post('/api/auth/forgot', { email: email.trim() }))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (sent) {
    return (
      <AuthFrame workspaceName={ws?.name} title={sent.email_enabled ? 'Проверьте почту' : 'Обратитесь к администратору'}>
        <div className="mt-4 space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-accent-soft text-accent-ink grid place-items-center">
            <Icon name={sent.email_enabled ? 'mail' : 'shield'} className="w-7 h-7" />
          </div>
          {sent.email_enabled ? (
            <p className="text-muted leading-relaxed">
              Если <b className="text-fg">{email.trim()}</b> принадлежит сотруднику, на почту уже идёт письмо со ссылкой. Она действует 30 минут и сработает один раз.
              Письма нет несколько минут — проверьте «Спам».
            </p>
          ) : (
            <p className="text-muted leading-relaxed">
              В компании пока не настроена отправка писем. Попросите администратора: в разделе «Пользователи» он выдаст вам одноразовую ссылку для смены пароля.
            </p>
          )}
          <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-accent-ink hover:underline">
            <Icon name="back" className="w-4 h-4" /> Вернуться ко входу
          </Link>
        </div>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame workspaceName={ws?.name} title="Восстановление пароля" subtitle="Укажите рабочую почту или логин — пришлём ссылку для нового пароля.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email или логин">
          <input className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus required placeholder="ivan@company.ru" />
        </Field>
        {error && <p className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{error}</p>}
        <Button type="submit" className="w-full h-11" loading={loading} disabled={email.trim().length < 3}>
          Получить ссылку
        </Button>
      </form>
      <p className="text-sm text-muted mt-6">
        Вспомнили?{' '}
        <Link to="/login" className="font-semibold text-accent-ink hover:underline">Войти</Link>
      </p>
    </AuthFrame>
  )
}

export default Forgot
