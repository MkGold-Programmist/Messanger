import { tr } from '../../lib/i18n.js'
import {useState} from 'react'
import {COLLECTIONS,collectionPatch} from '../../lib/collections'
import {useStudio,updateStudio} from '../../lib/studio'
export default function CollectionPicker({user,save}){
 const [busy,setBusy]=useState(false)
 const studio=useStudio()
 const choose=async c=>{if(busy)return;setBusy(true);try{await save(collectionPatch(c),null);updateStudio({custom:false})}finally{setBusy(false)}}
 return <fieldset disabled={busy} className="cw-collections mb-6"><legend className="font-semibold">{tr("Коллекции оформления")}</legend><p className="text-xs text-muted mb-3">{tr("Готовые сочетания палитры, формы сообщений, фона и шрифта.")}</p><div className="cw-collection-grid">{COLLECTIONS.map(c=><button key={c.id} type="button" aria-pressed={!studio.custom&&Object.entries(collectionPatch(c)).every(([k,v])=>user[k]===v)} onClick={()=>choose(c)}><span className="cw-collection-art" style={{'--c1':c.colors[0],'--c2':c.colors[1]}} aria-hidden="true"><i/><i/><i/></span><strong>{c.label}</strong><small>{tr(c.note)}</small></button>)}</div></fieldset>
}
