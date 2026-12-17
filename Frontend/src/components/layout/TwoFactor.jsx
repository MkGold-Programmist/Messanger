import { tr } from '../../lib/i18n.js'
import { useState } from 'react'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { Button, Field, inputClass } from '../ui/kit'
import Icon from '../ui/Icon'

// Двухэтапная проверка: QR-код для приложения-аутентификатора, подтверждение и резервные коды.
const TwoFactor = ({ forced = false }) => {
  const { user, setUser, workspace, toast, refreshMe } = useApp()
  const [step, setStep] = useState(null) // null | {secret, qr} | {backup}
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [disabling, setDisabling] = useState(false)

  const start = async () => {
    setBusy(true)
    try {
      const r = await api.post('/api/auth/2fa/setup')
      const { default: QRCode } = await import('qrcode') // грузится только при настройке
      const qr = await QRCode.toDataURL(r.uri, { margin: 1, width: 220, color: { dark: '#15171c', light: '#ffffff' } })
      setStep({ secret: r.secret, qr })
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const confirm = async () => {
    setBusy(true)
    try {
      const r = await api.post('/api/auth/2fa/enable', { code })
      setStep({ backup: r.backup_codes, user: r.user })
      setCode('')
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const finish = () => {
    setUser(step.user)
    if (forced) refreshMe().catch(() => {})
    setStep(null)
    toast(tr("Двухэтапная проверка включена"))
  }

  const disable = async () => {
    setBusy(true)
    try {
      const r = await api.post('/api/auth/2fa/disable', { password, code })
      setUser(r.user)
      setDisabling(false)
      setPassword('')
      setCode('')
      toast(tr("Двухэтапная проверка выключена"))
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  if (step?.backup) {
    return (
      <div>
        <p className="font-semibold flex items-center gap-2"><Icon name="key" className="w-5 h-5 text-accent-ink" /> {tr("Резервные коды")}</p>
        <p className="text-sm text-muted mt-1">{tr("Сохраните их в надёжном месте. Каждый код срабатывает один раз — на случай, если телефон потеряется. Больше мы их не покажем.")}</p>
        <div className="grid grid-cols-2 gap-2 mt-3 p-3 rounded-xl bg-raised font-mono text-[15px] text-center select-all">
          {step.backup.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="flex gap-2 mt-3 flex-wrap">
          <Button variant="soft" onClick={() => navigator.clipboard?.writeText(step.backup.join('\n')).then(() => toast(tr("Коды скопированы")))}>
            <Icon name="copy" className="w-4 h-4" /> {tr("Скопировать")}
          </Button>
          <Button onClick={finish}>{tr("Я сохранил(а) коды")}</Button>
        </div>
      </div>
    )
  }

  if (step?.secret) {
    return (
      <div>
        <ol className="space-y-3 text-[14px]">
          <li>
            <b>1.</b> {tr("Откройте приложение-аутентификатор (Google Authenticator, Яндекс Ключ, 1Password…) и отсканируйте код.")}
          </li>
        </ol>
        <div className="flex flex-col sm:flex-row items-center gap-4 mt-3">
          <img src={step.qr} alt={tr("QR-код для приложения-аутентификатора")} className="w-44 h-44 rounded-xl border border-line bg-white p-1" />
          <div className="text-[13px] text-muted">
            {tr("Не сканируется? Введите ключ вручную:")}
            <code className="block mt-1 p-2 rounded-lg bg-raised text-fg font-mono text-[12.5px] break-all select-all">{step.secret}</code>
          </div>
        </div>
        <div className="mt-4">
          <Field label={tr("2. Введите 6 цифр из приложения")}>
            <div className="flex gap-2">
              <input
                className={`${inputClass} tracking-[0.4em] font-bold text-center max-w-44`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && code.length === 6 && confirm()}
                autoFocus
              />
              <Button onClick={confirm} loading={busy} disabled={code.length !== 6} className="h-11">
                {tr("Включить")}
              </Button>
            </div>
          </Field>
        </div>
      </div>
    )
  }

  if (user.totp_enabled) {
    return (
      <div>
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-ok/15 text-ok grid place-items-center"><Icon name="shield" /></span>
          <div className="flex-1">
            <p className="font-semibold">{tr("Двухэтапная проверка включена")}</p>
            <p className="text-sm text-muted">{tr("При входе нужен код из приложения-аутентификатора.")}</p>
          </div>
          {!workspace?.require_2fa && !disabling && (
            <Button variant="danger" className="h-9" onClick={() => setDisabling(true)}>{tr("Выключить")}</Button>
          )}
        </div>
        {disabling && (
          <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 mt-3">
            <input className={inputClass} type="password" placeholder={tr("Пароль")} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            <input className={inputClass} placeholder={tr("Код или резервный код")} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
            <Button variant="dangerSolid" className="h-11" loading={busy} disabled={!password || code.length < 6} onClick={disable}>{tr("Выключить")}</Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-3">
      <span className="w-10 h-10 rounded-xl bg-accent-soft text-accent-ink grid place-items-center"><Icon name="key" /></span>
      <div className="flex-1">
        <p className="font-semibold">{tr("Двухэтапная проверка")}</p>
        <p className="text-sm text-muted">
          {tr(forced ? 'Компания требует второй фактор: без него войти не получится.' : 'Даже если пароль утечёт, без телефона в аккаунт не войти.')}
        </p>
      </div>
      <Button onClick={start} loading={busy} className="h-9">{tr("Включить")}</Button>
    </div>
  )
}

export default TwoFactor
