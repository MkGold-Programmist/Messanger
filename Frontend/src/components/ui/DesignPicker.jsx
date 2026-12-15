import { styles } from '../../lib/styles'
import TabArt from './TabArt'
export default function DesignPicker({ user, save }) {
  return <fieldset className="mb-6"><legend className="font-semibold mb-2">Стиль переписки</legend>
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{styles.map(([id,label,ink,radius,shape],i)=>
      <button key={id} type="button" aria-pressed={(user.design || 'studio')===id} onClick={()=>save({design:id},null)}
        style={{'--swatch':ink}} className="design-card">
        <span className="flex items-center gap-2" aria-hidden="true"><span style={{borderRadius:shape}} className="design-sample"><TabArt name={['chats','star','book','briefcase','edit','sun','send','draft','image','grid','eye','shield'][i]}/></span><i style={{borderRadius:radius}} /></span>
        {label}</button>)}</div>
    <label className="mt-4 flex items-center justify-between">Шрифт сообщений<select value={user.message_font || 'system'} onChange={e=>save({message_font:e.target.value},null)} className="bg-raised p-2 rounded-lg">
      {Object.entries({system:'Системный',serif:'С засечками',mono:'Моноширинный',human:'Verdana'}).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label className="mt-2 flex items-center justify-between">Размер текста<select className="bg-raised p-2 rounded-lg" value={user.message_size || 15} onChange={e=>save({message_size:Number(e.target.value)},null)}>
      {[13,15,17,19,22].map(n=><option key={n} value={n}>{n} px</option>)}</select></label>
    <div className="message-preview mt-3 p-3 bg-raised">Так будет выглядеть сообщение команды.</div>
  </fieldset>
}
