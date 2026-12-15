import { useState } from 'react'
import { ACCENTS, accentOf } from '../../lib/accent'
import Icon from './Icon'

export default function AccentPicker({ user, save }) {
  const [busy, setBusy] = useState(false)
  const current = accentOf(user.accent)
  const choose = async (id) => {
    if (busy || id === current.id) return
    setBusy(true)
    try { await save({ accent: id }, null) } finally { setBusy(false) }
  }
  return (
    <fieldset className="cw-appearance-section mb-6" disabled={busy}>
      <legend className="font-semibold mb-1">Палитра мессенджера</legend>
      <p className="text-[13px] text-muted mb-3">Акцент интерфейса в светлой и тёмной теме. Настройка видна только вам.</p>
      <div className="cw-palette-grid">
        {ACCENTS.map((a) => (
          <button key={a.id} type="button" className="cw-palette-card" aria-pressed={current.id === a.id} onClick={() => choose(a.id)} style={{ '--sw-l': a.light, '--sw-d': a.dark }}>
            <span className="cw-palette-sample" aria-hidden="true">
              <span className="cw-palette-day"><i/><i/></span>
              <span className="cw-palette-night"><i/><i/></span>
              {current.id === a.id && <span className="cw-palette-check"><Icon name="check" className="w-3.5 h-3.5" /></span>}
            </span>
            <span className="cw-palette-name">{a.label}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}
