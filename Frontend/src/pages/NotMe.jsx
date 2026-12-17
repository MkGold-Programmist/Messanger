import { tr } from '../lib/i18n.js'
import { useLocale } from '../lib/useLocale'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { Button } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import AuthFrame from './AuthFrame'

// «Это не я» из оповещения о новом входе. Сеанс завершается только по нажатию кнопки:
// почтовые сканеры, которые сами открывают ссылки из писем, ничего не сломают.
const NotMe = () => {
  useLocale()
  const [params] = useSearchParams()
  const token = params.get('t') || ''
  const { user } = useApp()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState(token.length < 20 ? "В ссылке нет кода. Откройте её из оповещения целиком." : '')

  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      setDone(await api.post('/api/auth/not-me', { token }))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <AuthFrame title={done.already ? tr("Сеанс уже завершён") : tr("Чужой сеанс завершён")} subtitle={tr('{device} больше не имеет доступа к аккаунту.', { device: done.device })}>
        <div className="w-14 h-14 rounded-2xl bg-emerald-500/12 text-emerald-600 grid place-items-center mb-5">
          <Icon name="shield" className="w-7 h-7" />
        </div>
        <ol className="space-y-2.5 mb-6 text-[14.5px]">
          <li className="flex gap-2.5"><b className="w-6 h-6 shrink-0 rounded-full bg-accent-soft text-accent-ink grid place-items-center text-[13px]">1</b>{tr("Смените пароль — раз кто-то вошёл, он его знает.")}</li>
          <li className="flex gap-2.5"><b className="w-6 h-6 shrink-0 rounded-full bg-accent-soft text-accent-ink grid place-items-center text-[13px]">2</b>{tr("Включите вход по коду из приложения (2FA).")}</li>
          <li className="flex gap-2.5"><b className="w-6 h-6 shrink-0 rounded-full bg-accent-soft text-accent-ink grid place-items-center text-[13px]">3</b>{tr("Проверьте список активных сеансов.")}</li>
        </ol>
        {user ? (
          <Link to="/settings"><Button className="w-full h-11">{tr("Открыть настройки безопасности")}</Button></Link>
        ) : (
          <div className="grid gap-2.5">
            <Link to="/forgot"><Button className="w-full h-11">{tr("Сменить пароль")}</Button></Link>
            <Link to="/login"><Button variant="ghost" className="w-full h-11">{tr("Войти")}</Button></Link>
          </div>
        )}
      </AuthFrame>
    )
  }

  return (
    <AuthFrame title={tr("Это были не вы?")} subtitle={tr("Мы сразу завершим сеанс, о котором пришло оповещение. Остальные ваши устройства продолжат работать.")}>
      {error && (
        <p role="alert" className="mb-4 px-3.5 py-2.5 rounded-xl bg-danger/10 text-danger text-[14px] font-semibold">{tr(error)}</p>
      )}
      <Button className="w-full h-11" onClick={confirm} disabled={busy || token.length < 20}>
        {busy ? tr("Завершаем…") : tr("Это не я — завершить сеанс")}
      </Button>
      <Link to="/" className="block mt-3 text-center text-[14px] text-muted hover:text-fg">{tr("Это был я, всё в порядке")}</Link>
    </AuthFrame>
  )
}

export default NotMe
