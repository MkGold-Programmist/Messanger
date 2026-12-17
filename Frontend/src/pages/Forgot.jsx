import { tr } from '../lib/i18n.js'
import { useLocale } from '../lib/useLocale'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { Button, Field, inputClass } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import AuthFrame from './AuthFrame'

// «Забыли пароль?» — ответ всегда одинаковый, чтобы по нему нельзя было узнать, кто работает в компании.
const Forgot = () => {
  useLocale()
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
      <AuthFrame workspaceName={ws?.name} title={sent.email_enabled ? tr("Проверьте почту") : tr("Обратитесь к администратору")}>
        <div className="mt-4 space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-accent-soft text-accent-ink grid place-items-center">
            <Icon name={sent.email_enabled ? 'mail' : 'shield'} className="w-7 h-7" />
          </div>
          {sent.email_enabled ? (
            <p className="text-muted leading-relaxed">
              {tr("Если")} <b className="text-fg">{email.trim()}</b> {tr("принадлежит сотруднику, на почту уже идёт письмо со ссылкой. Она действует 30 минут и сработает один раз. Письма нет несколько минут — проверьте «Спам».")}
            </p>
          ) : (
            <p className="text-muted leading-relaxed">
              {tr("В компании пока не настроена отправка писем. Попросите администратора: в разделе «Пользователи» он выдаст вам одноразовую ссылку для смены пароля.")}
            </p>
          )}
          <Link to="/login" className="inline-flex items-center gap-1.5 font-semibold text-accent-ink hover:underline">
            <Icon name="back" className="w-4 h-4" /> {tr("Вернуться ко входу")}
          </Link>
        </div>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame workspaceName={ws?.name} title={tr("Восстановление пароля")} subtitle={tr("Укажите рабочую почту или логин — пришлём ссылку для нового пароля.")}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={tr("Email или логин")}>
          <input className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus required placeholder="ivan@company.ru" />
        </Field>
        {error && <p className="text-sm text-danger bg-danger/8 border border-danger/25 rounded-xl px-3.5 py-2.5">{tr(error)}</p>}
        <Button type="submit" className="w-full h-11" loading={loading} disabled={email.trim().length < 3}>
          {tr("Получить ссылку")}
        </Button>
      </form>
      <p className="text-sm text-muted mt-6">
        {tr("Вспомнили?")}{' '}
        <Link to="/login" className="font-semibold text-accent-ink hover:underline">{tr("Войти")}</Link>
      </p>
    </AuthFrame>
  )
}

export default Forgot
