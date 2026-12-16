import { useState } from 'react'
import { fonts, styles, themeGlyph } from '../../lib/styles'
import TabArt from './TabArt'
export default function DesignPicker({ user, save }) {
  const [hovered, setHovered] = useState(null)
  const [theme, label, ink, radius] = styles.find(([id]) => id === (hovered || user.design)) || styles[0]
  return <fieldset className="mb-6"><legend className="font-semibold mb-2">Стиль переписки</legend>
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{styles.map(([id,label,ink,radius,shape])=>
      <button key={id} type="button" aria-pressed={(user.design || 'studio')===id} onFocus={()=>setHovered(id)} onBlur={()=>setHovered(null)} onMouseEnter={()=>setHovered(id)} onMouseLeave={()=>setHovered(null)} onClick={()=>save({design:id},null)}
        style={{'--swatch':ink}} className="design-card">
        <span className="flex items-center gap-2" aria-hidden="true"><span style={{borderRadius:shape}} className="design-sample"><TabArt name={themeGlyph(id, 'chats')}/></span><i style={{borderRadius:radius}} /></span>
        {label}</button>)}</div>
    <label className="mt-4 flex items-center justify-between">Шрифт сообщений<select value={user.message_font || 'system'} onChange={e=>save({message_font:e.target.value},null)} className="bg-raised p-2 rounded-lg">
      {Object.entries({system:'Системный',serif:'С засечками',mono:'Моноширинный',human:'Verdana'}).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label className="mt-2 flex items-center justify-between">Размер текста<select className="bg-raised p-2 rounded-lg" value={user.message_size || 15} onChange={e=>save({message_size:Number(e.target.value)},null)}>
      {[13,15,17,19,22].map(n=><option key={n} value={n}>{n} px</option>)}</select></label>
    <section aria-label="Предпросмотр темы" className="mt-4 rounded-2xl border border-line bg-raised p-4">
      <h3 className="flex items-center gap-2 mb-3 text-sm font-semibold"><span className="w-6" style={{color:ink}}><TabArt name={themeGlyph(theme,'chats')} /></span>Командный чат · {label}</h3>
      <div className="grid gap-2" style={{fontFamily:fonts[user.message_font],fontSize:user.message_size || 15}}>
        <p className="justify-self-start bg-panel px-3 py-2" style={{borderRadius:radius}}>Макет готов к просмотру?</p>
        <p className="justify-self-end px-3 py-2 text-white" style={{background:ink,borderRadius:radius}}>Да, отправляю в чат!</p>
      </div>
    </section>
  </fieldset>
}
