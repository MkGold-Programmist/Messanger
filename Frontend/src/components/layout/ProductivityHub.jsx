import { tr } from '../../lib/i18n.js'
import {useEffect,useState} from 'react'
import {useNavigate,useLocation} from 'react-router-dom'
import {useApp} from '../../context/AppContext'
import {useChats} from '../../context/ChatsContext'
import {useStudio,updateStudio,studioOwner} from '../../lib/studio'
import {Modal,Toggle} from '../ui/kit'
import Icon from '../ui/Icon'

const actions={search:['Поиск','search'],inbox:['Важное','star'],drafts:['Черновики','draft'],calendar:['Календарь','calendar'],work:['Работа','briefcase'],people:['Сотрудники','users'],feed:['Лента','feed'],settings:['Настройки','settings']}
export function StudioSettings(){
 const p=useStudio()
 return <section className="cw-studio-settings mb-6"><h3 className="font-semibold">{tr("Студия интерфейса")}</h3><p className="text-xs text-muted">{tr("Персональные настройки на этом устройстве.")}</p>
 <label>{tr("Анимации")}<select value={p.motion} onChange={e=>updateStudio({motion:e.target.value})}><option value="full">{tr("Полные")}</option><option value="subtle">{tr("Мягкие")}</option><option value="off">{tr("Без движения")}</option></select></label>
 <label>{tr("Стекло")}<select value={p.glass} onChange={e=>updateStudio({glass:e.target.value})}><option value="clear">{tr("Прозрачное")}</option><option value="balanced">{tr("Сбалансированное")}</option><option value="solid">{tr("Непрозрачное")}</option></select></label>
 <div className="cw-studio-row"><span>{tr("Экономия ресурсов")}</span><Toggle checked={p.performance} onChange={performance=>updateStudio({performance})}/></div>
 <div className="cw-studio-row"><span>{tr("Собственная палитра")}</span><Toggle checked={p.custom} onChange={custom=>updateStudio({custom})}/></div>
 {p.custom&&<div className="cw-studio-row"><label>{tr("Светлая")} <input type="color" value={p.light} onChange={e=>updateStudio({light:e.target.value})}/></label><label>{tr("Тёмная")} <input type="color" value={p.dark} onChange={e=>updateStudio({dark:e.target.value})}/></label></div>}
 <p className="text-xs text-muted mt-2">{tr("Быстрые действия (до шести)")}</p><div className="cw-studio-chips">{Object.entries(actions).map(([id,[label]])=><button type="button" key={id} aria-pressed={p.actions.includes(id)} disabled={!p.actions.includes(id)&&p.actions.length>=6} onClick={()=>updateStudio({actions:p.actions.includes(id)?p.actions.filter(x=>x!==id):[...p.actions,id]})}>{tr(label)}</button>)}</div></section>
}
export default function ProductivityHub(){
 const {user}=useApp(),{chats,pending}=useChats(),navigate=useNavigate()
 const {pathname}=useLocation()
 const p=useStudio()
 const [open,setOpen]=useState(false),[tab,setTab]=useState('inbox'),[q,setQ]=useState(''),[clock,setClock]=useState(()=>Date.now())
 useEffect(()=>{studioOwner(user?.id);return()=>studioOwner(null)},[user?.id])
 useEffect(()=>{const show=e=>{setTab(e.detail||'inbox');setOpen(true)};window.addEventListener('cw:hub',show);return()=>window.removeEventListener('cw:hub',show)},[])
 useEffect(()=>{if(!p.focusUntil)return;const tick=()=>setClock(Date.now());const id=setInterval(tick,1000);return()=>clearInterval(id)},[p.focusUntil])
 const focused=p.focusUntil>clock
 const active=chats.filter(c=>!c.is_archived)
 const drafts=active.filter(c=>c.type!=='secret'&&c.draft?.trim()).sort((a,b)=>(b.draft_at||'').localeCompare(a.draft_at||''))
 const important=active.filter(c=>c.unread_count>0&&(c.mentions>0||!c.is_muted)).sort((a,b)=>(b.mentions||0)-(a.mentions||0)||(b.unread_count||0)-(a.unread_count||0))
 const go=id=>{setOpen(false);if(id==='search')window.dispatchEvent(new Event('bastion:palette'));else if(['inbox','drafts'].includes(id)){setTab(id);setOpen(true)}else navigate('/'+id)}
 const rows=(tab==='drafts'?drafts:tab==='notifications'?active.filter(c=>c.unread_count>0):important).filter(c=>(c.title||'').toLocaleLowerCase('ru').includes(q.toLocaleLowerCase('ru')))
 return <><button type="button" hidden={pathname.startsWith("/c/")} className="cw-hub-launch" aria-label={tr("Рабочий центр")} onClick={()=>setOpen(true)}><Icon name="grid"/>{focused&&<span/>}</button><Modal open={open} onClose={()=>setOpen(false)} title={tr("Рабочий центр CompWork")} wide>
 <div className="cw-hub-focus"><div><strong>{focused?tr("Режим концентрации включён"):tr("Режим концентрации")}</strong><p>{focused?Math.ceil((p.focusUntil-clock)/60000)+' мин. осталось':tr("Отключает обычные уведомления внутри приложения")}</p></div><button type="button" onClick={()=>{const now=Date.now();setClock(now);updateStudio({focusUntil:focused?0:now+25*60000})}}>{focused?tr("Завершить"):tr("25 мин.")}</button></div>
 <div className="cw-hub-actions">{p.actions.map(id=><button key={id} type="button" onClick={()=>go(id)}><Icon name={actions[id][1]}/>{tr(actions[id][0])}</button>)}</div>
 <div className="cw-studio-chips" role="group" aria-label={tr("Разделы центра")}>{[['inbox','Важное'],['notifications','Уведомления'],['drafts','Черновики']].map(([id,label])=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>{setTab(id);setQ('')}}>{tr(label)}</button>)}</div>
 <input className="cw-hub-search" value={q} onChange={e=>setQ(e.target.value)} placeholder={tr("Найти чат")} aria-label={tr("Фильтр чатов")}/>
 {tab!=='drafts'&&pending.length>0&&<div className="cw-hub-list">{pending.slice(0,10).map(m=><button key={m.id} type="button" onClick={()=>{setOpen(false);navigate('/c/'+m.chat_id+'?m='+m.id)}}><Icon name="stamp"/><span>{tr("Ожидает согласования")}</span></button>)}</div>}
 <div className="cw-hub-list">{rows.map(c=><button key={c.id} type="button" onClick={()=>{setOpen(false);navigate('/c/'+c.id)}}><Icon name={tab==='drafts'?'draft':'chat'}/><span><strong>{c.title}</strong><small>{tab==='drafts'?tr("Продолжить черновик"):c.mentions?'Упоминания: '+c.mentions:'Непрочитано: '+c.unread_count}</small></span></button>)}{!rows.length&&<p className="text-sm text-muted p-3">{tr("Нет подходящих чатов")}</p>}</div>
 </Modal></>
}
