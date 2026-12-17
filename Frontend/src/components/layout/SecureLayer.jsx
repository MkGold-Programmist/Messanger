import { tr } from '../../lib/i18n.js'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../../context/AppContext'
import Icon from '../ui/Icon'

/*
  «Защитный режим» (включается администратором):
  1. Невидимый для работы, но заметный на снимке водяной знак с именем, логином и датой зрителя.
     Если скриншот утёк — сразу видно, с чьего экрана.
  2. Экран размывается, когда окно теряет фокус (переключение на запись экрана, демонстрация).
  3. Клавиша PrintScreen очищает буфер обмена.
*/
const SecureLayer = () => {
  const { user, workspace } = useApp()
  const [hidden, setHidden] = useState(false)
  const enabled = !!workspace?.secure_mode && !!user

  const stamp = useMemo(() => {
    if (!user) return ''
    const d = new Date()
    const date = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`
    return `${user.display_name} @${user.username} ${date}`
  }, [user])

  const background = useMemo(() => {
    const text = stamp.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='420' height='260'><text x='20' y='120' transform='rotate(-24 210 130)' font-family='Golos Text,sans-serif' font-size='13' font-weight='600' fill='rgb(128,128,128)' fill-opacity='0.065'>${text}</text></svg>`
    return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`
  }, [stamp])

  useEffect(() => {
    if (!enabled) return
    const hide = () => setHidden(true)
    const show = () => setHidden(false)
    const onVisibility = () => (document.hidden ? hide() : show())
    const onKey = (e) => {
      if (e.key === 'PrintScreen') {
        navigator.clipboard?.writeText('').catch(() => {})
        hide()
        setTimeout(show, 1500)
      }
    }
    window.addEventListener('blur', hide)
    window.addEventListener('focus', show)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('keyup', onKey)
    return () => {
      window.removeEventListener('blur', hide)
      window.removeEventListener('focus', show)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('keyup', onKey)
    }
  }, [enabled])

  if (!enabled) return null
  return (
    <>
      <div aria-hidden="true" className="fixed inset-0 z-[70] pointer-events-none" style={{ backgroundImage: background }} />
      {hidden && (
        <div className="fixed inset-0 z-[90] backdrop-blur-2xl bg-bg/70 grid place-items-center animate-fade" onClick={() => setHidden(false)}>
          <div className="flex flex-col items-center gap-3 text-center px-6">
            <div className="w-14 h-14 rounded-2xl bg-seal/15 text-seal grid place-items-center">
              <Icon name="lock" className="w-7 h-7" />
            </div>
            <p className="font-bold">{tr("Содержимое скрыто")}</p>
            <p className="text-sm text-muted max-w-xs">{tr("Защитный режим прячет переписку, когда окно не активно. Нажмите, чтобы продолжить.")}</p>
          </div>
        </div>
      )}
    </>
  )
}

export default SecureLayer
