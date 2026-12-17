import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { currentSubscription, disablePush, enablePush, isIosBrowser, pushSupported } from '../../lib/push'
import { useApp } from '../../context/AppContext'
import { useChats } from '../../context/ChatsContext'
import { Button, Toggle } from '../ui/kit'

// Статус и управление push-уведомлениями на текущем устройстве.
const PushSettings = () => {
  const { toast } = useApp()
  const { setPushActive } = useChats()
  const [state, setState] = useState('checking') // checking | on | off | denied | unsupported | ios
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (isIosBrowser() && !pushSupported()) return setState('ios')
    if (!pushSupported()) return setState('unsupported')
    if (Notification.permission === 'denied') return setState('denied')
    currentSubscription().then((s) => setState(s && Notification.permission === 'granted' ? 'on' : 'off')).catch(() => setState('off'))
  }, [])

  const toggle = async (on) => {
    setBusy(true)
    try {
      if (on) {
        await enablePush()
        setState('on')
        setPushActive(true)
        toast(tr("Уведомления включены"))
      } else {
        await disablePush()
        setState('off')
        setPushActive(false)
        toast(tr("Уведомления выключены"))
      }
    } catch (e) {
      if (Notification?.permission === 'denied') setState('denied')
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    setBusy(true)
    try {
      const r = await api.post('/api/push/test')
      toast(r.delivered ? tr("Проверочное уведомление отправлено") : tr("Push-сервис не принял уведомление — попробуйте выключить и включить снова"), r.delivered ? 'info' : 'error')
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const text = {
    checking: 'Проверяем…',
    on: 'Включены. Сообщения придут, даже если CompWork закрыт.',
    off: 'Выключены. Включите, чтобы не пропускать сообщения, визы и поручения.',
    denied: 'Запрещены в браузере. Нажмите на значок замка в адресной строке → Уведомления → Разрешить, затем обновите страницу.',
    unsupported: 'Этот браузер не поддерживает уведомления.',
    ios: 'На iPhone: «Поделиться» → «На экран «Домой»», откройте CompWork с экрана «Домой» и включите уведомления здесь.',
  }[state]

  return (
    <div className="mt-5">
      <div className="flex items-center gap-4">
        <div className="flex-1">
          <p className="font-semibold">{tr("Уведомления на этом устройстве")}</p>
          <p className={`text-sm ${state === 'denied' ? 'text-danger' : 'text-muted'}`}>{tr(text)}</p>
        </div>
        {(state === 'on' || state === 'off') && <Toggle checked={state === 'on'} disabled={busy} onChange={toggle} />}
      </div>
      {state === 'on' && (
        <Button variant="soft" className="mt-3 h-9 text-[13px]" onClick={test} loading={busy}>
          {tr("Отправить проверочное уведомление")}
        </Button>
      )}
    </div>
  )
}

export default PushSettings
