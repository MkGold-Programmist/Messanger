import { tr } from '../../lib/i18n.js'
import { useState } from 'react'
import { styles, styleOf, themeGlyph } from '../../lib/styles'
import TabArt from './TabArt'
import Icon from './Icon'

export default function DesignPicker({ user, save }) {
  const [busy, setBusy] = useState(false)
  const current = styleOf(user.design)[0]
  const choose = async (patch) => {
    if (busy) return
    setBusy(true)
    try { await save(patch, null) } finally { setBusy(false) }
  }
  return (
    <fieldset className="cw-appearance-section mb-6" disabled={busy}>
      <legend className="font-semibold mb-1">{tr("Стиль переписки")}</legend>
      <p className="text-[13px] text-muted mb-3">{tr("Форма сообщений, узор и характер навигации.")}</p>
      <div className="cw-design-grid">
        {styles.map(([id,label,ink,radius,shape,pattern]) => (
          <button key={id} type="button" aria-pressed={current === id} onClick={() => current !== id && choose({ design:id })}
            style={{'--swatch':ink,'--sample-radius':radius+'px','--sample-pattern':pattern}} className="cw-style-card">
            <span className="cw-style-preview" aria-hidden="true">
              <span className="cw-style-rail"><span style={{borderRadius:shape}}><TabArt name={themeGlyph(id, 'chats')} /></span><i/><i/></span>
              <span className="cw-style-messages"><i/><i/><i/></span>
              {current === id && <span className="cw-palette-check"><Icon name="check" className="w-3.5 h-3.5" /></span>}
            </span>
            <span className="cw-palette-name">{tr(label)}</span>
          </button>
        ))}
      </div>
      <div className="cw-font-settings mt-4">
        <label className="flex items-center justify-between gap-3">{tr("Шрифт сообщений")}
          <select value={user.message_font || 'system'} onChange={e=>choose({message_font:e.target.value})} className="bg-raised p-2 rounded-lg">
            {Object.entries({system:'Системный',serif:'С засечками',mono:'Моноширинный',human:'Verdana',editorial:'Editorial · Cambria',compact:'Compact · Arial',golos:'Golos Text'}).map(([id,label])=><option key={id} value={id}>{tr(label)}</option>)}
          </select>
        </label>
        <label className="flex items-center justify-between gap-3">{tr("Размер текста")}
          <select className="bg-raised p-2 rounded-lg" value={user.message_size || 15} onChange={e=>choose({message_size:Number(e.target.value)})}>
            {[13,15,17,19,22].map(n=><option key={n} value={n}>{n} px</option>)}
          </select>
        </label>
      </div>
      <div className="cw-message-example mt-3" aria-label={tr("Пример оформления сообщения")}>
        <span className="text-xs text-muted">{tr("Пример сообщения")}</span>
        <div className="message-preview cw-example-bubble">{tr("Коллеги, встречаемся в 10:00.")}</div>
      </div>
    </fieldset>
  )
}
