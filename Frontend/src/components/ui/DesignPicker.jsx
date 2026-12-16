import { useState } from 'react'
import { fonts, styles, styleOf, themeGlyph } from '../../lib/styles'
import TabArt from './TabArt'
import Icon from './Icon'

export default function DesignPicker({ user, save }) {
  const [busy, setBusy] = useState(false)
  const [hovered,setHovered] = useState(null)
  const [theme,label,ink,radius] = styleOf(hovered || user.design)
  const current = styleOf(user.design)[0]
  const choose = async (patch) => {
    if (busy) return
    setBusy(true)
    try { await save(patch, null) } finally { setBusy(false) }
  }
  return (
    <fieldset className="cw-appearance-section mb-6" disabled={busy}>
      <legend className="font-semibold mb-1">Стиль переписки</legend>
      <p className="text-[13px] text-muted mb-3">Форма сообщений, узор и характер навигации.</p>
      <div className="cw-design-grid">
        {styles.map(([id,label,ink,radius,shape,pattern]) => (
          <button key={id} type="button" onMouseEnter={()=>setHovered(id)} onMouseLeave={()=>setHovered(null)} onFocus={()=>setHovered(id)} onBlur={()=>setHovered(null)} aria-pressed={current === id} onClick={() => current !== id && choose({ design:id })}
            style={{'--swatch':ink,'--sample-radius':radius+'px','--sample-pattern':pattern}} className="cw-style-card">
            <span className="cw-style-preview" aria-hidden="true">
              <span className="cw-style-rail"><span style={{borderRadius:shape}}><TabArt name={themeGlyph(id, 'chats')} /></span><i/><i/></span>
              <span className="cw-style-messages"><i/><i/><i/></span>
              {current === id && <span className="cw-palette-check"><Icon name="check" className="w-3.5 h-3.5" /></span>}
            </span>
            <span className="cw-palette-name">{label}</span>
          </button>
        ))}
      </div>
      <div className="cw-font-settings mt-4">
        <label className="flex items-center justify-between gap-3">Шрифт сообщений
          <select value={user.message_font || 'system'} onChange={e=>choose({message_font:e.target.value})} className="bg-raised p-2 rounded-lg">
            {Object.entries({system:'Системный',serif:'С засечками',mono:'Моноширинный',human:'Verdana',editorial:'Editorial · Cambria',compact:'Compact · Arial',golos:'Golos Text'}).map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="flex items-center justify-between gap-3">Размер текста
          <select className="bg-raised p-2 rounded-lg" value={user.message_size || 15} onChange={e=>choose({message_size:Number(e.target.value)})}>
            {[13,15,17,19,22].map(n=><option key={n} value={n}>{n} px</option>)}
          </select>
        </label>
      </div>
    <section aria-label="Предпросмотр темы" className="mt-4 rounded-2xl border border-line bg-raised p-4">
      <h3 className="flex items-center gap-2 mb-3 text-sm font-semibold"><span className="w-6" style={{color:ink}}><TabArt name={themeGlyph(theme,'chats')} /></span>Командный чат · {label}</h3>
      <div className="grid gap-2" style={{fontFamily:fonts[user.message_font],fontSize:user.message_size || 15}}>
        <p className="justify-self-start bg-panel px-3 py-2" style={{borderRadius:radius}}>Макет готов к просмотру?</p>
        <p className="justify-self-end px-3 py-2 text-white" style={{background:ink,borderRadius:radius}}>Да, отправляю в чат!</p>
      </div>
    </section>
    </fieldset>
  )
}
