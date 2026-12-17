import { tr } from '../../lib/i18n.js'
import { useState } from 'react'
import { revealAppearance } from '../../lib/nav'
import { appearanceMotion } from '../../lib/appearanceMotion'
import { ACCENTS, accentOf } from '../../lib/accent'
import Icon from './Icon'

export default function AccentPicker({ user, save }) {
  const [busy, setBusy] = useState(false)
  const current = accentOf(user.accent)
  const choose = (event, id) => {
    if (busy || id === current.id) return
    setBusy(true)
    revealAppearance(event.currentTarget, () => { save({ accent: id }, null).finally(() => setBusy(false)) }, appearanceMotion(id))
  }
  return (
    <fieldset className="cw-appearance-section mb-6" disabled={busy}>
      <legend className="font-semibold mb-1">{tr("Палитра мессенджера")}</legend>
      <p className="text-[13px] text-muted mb-3">{tr("Акцент интерфейса в светлой и тёмной теме. Настройка видна только вам.")}</p>
      <div className="cw-palette-grid">
        {ACCENTS.map((a) => (
          <button key={a.id} type="button" className="cw-palette-card" aria-pressed={current.id === a.id} onClick={(event) => choose(event, a.id)} style={{ '--sw-l': a.light, '--sw-d': a.dark }}>
            <span className="cw-palette-sample" aria-hidden="true">
              <span className="cw-palette-day"><i/><i/></span>
              <span className="cw-palette-night"><i/><i/></span>
              {current.id === a.id && <span className="cw-palette-check"><Icon name="check" className="w-3.5 h-3.5" /></span>}
            </span>
            <span className="cw-palette-name">{tr(a.label)}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}
