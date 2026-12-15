import {useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {useChats} from '../../context/ChatsContext'
import {Avatar} from '../ui/kit'
import Icon from '../ui/Icon'
import WorkTools from './WorkTools'
import {priorityItems,groupSpaces,matchesText} from '../../lib/workDesk'

const labels={promise:'Договорённость',task:'Задача',deal:'Сделка'}
const actions=[['tasks','tasks','Новая задача'],['calendar','calendar','Назначить встречу'],['crm','funnel','Сделки'],['people','users','Сотрудники']]
function readPlan(id){try{const raw=JSON.parse(localStorage.getItem('cw.dayplan.'+id)||'[]');return Array.isArray(raw)?raw.filter(x=>typeof x?.id==='string'&&typeof x.text==='string').slice(0,20):[]}catch{return []}}
export default function WorkDesk({data,userId}){
 const navigate=useNavigate()
 const {chats}=useChats()
 const [filter,setFilter]=useState('all'),[query,setQuery]=useState(''),[space,setSpace]=useState('all')
 const [plan,setPlan]=useState(()=>readPlan(userId)),[draft,setDraft]=useState('')
 const update=next=>{setPlan(next);try{localStorage.setItem('cw.dayplan.'+userId,JSON.stringify(next))}catch{/* memory only */}}
 const add=e=>{e.preventDefault();if(!draft.trim()||plan.length>=20)return;update([...plan,{id:crypto.randomUUID(),text:draft.trim(),done:false}]);setDraft('')}
 const rows=priorityItems(data).filter(r=>(filter==='all'||(filter==='late'?r.late:r.type===filter))&&matchesText(query,r.title,labels[r.type]))
 const spaces=groupSpaces(chats).filter(c=>space==='all'||c.type===space)
 const done=plan.filter(x=>x.done).length
 return <div className="cw-workdesk">
 <section className="cw-work-hero"><div><span className="cw-work-kicker">COMPWORK / WORKSPACE</span><h2>Рабочий день под контролем</h2><p>Сосредоточьтесь на важных делах, а не на поиске по разделам.</p></div><div className="cw-work-shortcuts">{actions.map(([id,icon,label])=><button key={id} type="button" onClick={()=>id==='calendar'?navigate('/calendar',{state:{eventDraft:{}}}):navigate('/'+id+(id==='tasks'?'?new=1':''))}><Icon name={icon}/><span>{label}</span></button>)}</div></section>
 <WorkTools/>
 <div className="cw-work-grid">
 <section className="cw-work-panel"><header><h3>Приоритеты</h3><span>{rows.length}</span></header><input className="cw-work-input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Найти дело" aria-label="Поиск по приоритетам"/><div className="cw-work-filters">{[['all','Все'],['late','Просрочено'],['task','Задачи'],['promise','Обещания'],['deal','Сделки']].map(([id,label])=><button type="button" key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}</div><div className="cw-work-rows">{rows.slice(0,12).map(r=><button type="button" key={r.id} onClick={()=>navigate(r.href)}><span className="cw-work-icon"><Icon name={r.type==='task'?'tasks':r.type==='deal'?'funnel':'flag'}/></span><span><strong>{r.title}</strong><small>{labels[r.type]}{r.late?' · Просрочено':r.urgent?' · Высокий приоритет':''}</small></span><Icon name="chevron" className="w-4 h-4 text-muted"/></button>)}{!rows.length&&<p className="cw-work-empty">Подходящих дел нет.</p>}{rows.length>12&&<p className="cw-work-empty">Показаны первые 12. Уточните фильтр или поиск.</p>}</div></section>
 <section className="cw-work-panel"><header><h3>Личный план</h3><span>{done}/{plan.length}</span></header><p className="text-xs text-muted">Локальный список на этом устройстве, не задачи коллег.</p><progress className="cw-work-progress" max={Math.max(1,plan.length)} value={done} aria-label="Выполнение личного плана"/><form className="cw-work-add" onSubmit={add}><input className="cw-work-input" value={draft} maxLength={180} onChange={e=>setDraft(e.target.value)} placeholder="Добавить дело" aria-label="Новое личное дело"/><button type="submit" disabled={!draft.trim()||plan.length>=20} aria-label="Добавить дело"><Icon name="plus"/></button></form><div className="cw-work-plan">{plan.map(x=><div key={x.id}><label><input type="checkbox" checked={x.done} onChange={()=>update(plan.map(p=>p.id===x.id?{...p,done:!p.done}:p))}/><span>{x.text}</span></label><button type="button" aria-label={'Удалить '+x.text} onClick={()=>update(plan.filter(p=>p.id!==x.id))}><Icon name="x" className="w-4 h-4"/></button></div>)}</div>{done>0&&<button type="button" className="cw-work-clear" onClick={()=>update(plan.filter(x=>!x.done))}>Убрать выполненные</button>}</section>
 </div>
 <section className="cw-work-panel"><header><h3>Командные пространства</h3><span>{spaces.length}</span></header><div className="cw-work-filters">{[['all','Все'],['group','Группы'],['channel','Каналы']].map(([id,label])=><button key={id} type="button" aria-pressed={space===id} onClick={()=>setSpace(id)}>{label}</button>)}</div><div className="cw-work-spaces">{spaces.slice(0,12).map(c=><article key={c.id}><button type="button" onClick={()=>navigate('/c/'+c.id)}><Avatar src={c.avatar} name={c.title} id={c.id} size={38} group/><span><strong>{c.title}</strong><small>{c.type==='channel'?'Канал':'Группа'} · {c.unread_count||0} новых</small></span></button>{c.type==='group'&&<button type="button" className="cw-space-project" onClick={()=>navigate('/tasks?project='+c.id+'&title='+encodeURIComponent(c.title||''))}>Задачи проекта</button>}</article>)}</div>{!spaces.length&&<p className="cw-work-empty">Нет активных пространств этого типа.</p>}{spaces.length>12&&<button type="button" className="cw-work-clear" onClick={()=>navigate('/')}>Все чаты</button>}</section>
 </div>
}
