import { tr } from '../../lib/i18n.js'
import {useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {useChats} from '../../context/ChatsContext'
import {Avatar} from '../ui/kit'
import Icon from '../ui/Icon'
import WorkTools from './WorkTools'
import PersonalPlan from './PersonalPlan'
import {priorityItems,groupSpaces,matchesText} from '../../lib/workDesk'

const labels={promise:'Договорённость',task:'Задача',deal:'Сделка'}
const actions=[['tasks','tasks','Новая задача'],['calendar','calendar','Назначить встречу'],['crm','funnel','Сделки'],['people','users','Сотрудники']]
export default function WorkDesk({data,userId}){
 const navigate=useNavigate()
 const {chats}=useChats()
 const [filter,setFilter]=useState('all'),[query,setQuery]=useState(''),[space,setSpace]=useState('all')
 const rows=priorityItems(data).filter(r=>(filter==='all'||(filter==='late'?r.late:r.type===filter))&&matchesText(query,r.title,labels[r.type]))
 const spaces=groupSpaces(chats).filter(c=>space==='all'||c.type===space)
 return <div className="cw-workdesk">
 <section className="cw-work-hero"><div><span className="cw-work-kicker">COMPWORK / WORKSPACE</span><h2>{tr("Рабочий день под контролем")}</h2><p>{tr("Сосредоточьтесь на важных делах, а не на поиске по разделам.")}</p></div><div className="cw-work-shortcuts">{actions.map(([id,icon,label])=><button key={id} type="button" onClick={()=>id==='calendar'?navigate('/calendar',{state:{eventDraft:{}}}):navigate('/'+id+(id==='tasks'?'?new=1':''))}><Icon name={icon}/><span>{label}</span></button>)}</div></section>
 <WorkTools/>
 <div className="cw-work-grid">
 <section className="cw-work-panel"><header><h3>{tr("Приоритеты")}</h3><span>{rows.length}</span></header><input className="cw-work-input" value={query} onChange={e=>setQuery(e.target.value)} placeholder={tr("Найти дело")} aria-label={tr("Поиск по приоритетам")}/><div className="cw-work-filters">{[['all','Все'],['late','Просрочено'],['task','Задачи'],['promise','Обещания'],['deal','Сделки']].map(([id,label])=><button type="button" key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}</div><div className="cw-work-rows">{rows.slice(0,12).map(r=><button type="button" key={r.id} onClick={()=>navigate(r.href)}><span className="cw-work-icon"><Icon name={r.type==='task'?'tasks':r.type==='deal'?'funnel':'flag'}/></span><span><strong>{r.title}</strong><small>{labels[r.type]}{r.late?tr(" · Просрочено"):r.urgent?tr(" · Высокий приоритет"):''}</small></span><Icon name="chevron" className="w-4 h-4 text-muted"/></button>)}{!rows.length&&<p className="cw-work-empty">{tr("Подходящих дел нет.")}</p>}{rows.length>12&&<p className="cw-work-empty">{tr("Показаны первые 12. Уточните фильтр или поиск.")}</p>}</div></section>
 <PersonalPlan key={userId} userId={userId}/>
 </div>
 <section className="cw-work-panel"><header><h3>{tr("Командные пространства")}</h3><span>{spaces.length}</span></header><div className="cw-work-filters">{[['all','Все'],['group','Группы'],['channel','Каналы']].map(([id,label])=><button key={id} type="button" aria-pressed={space===id} onClick={()=>setSpace(id)}>{label}</button>)}</div><div className="cw-work-spaces">{spaces.slice(0,12).map(c=><article key={c.id}><button type="button" onClick={()=>navigate('/c/'+c.id)}><Avatar src={c.avatar} name={c.title} id={c.id} size={38} group/><span><strong>{c.title}</strong><small>{c.type==='channel'?tr("Канал"):tr("Группа")} · {c.unread_count||0} {tr("новых")}</small></span></button>{c.type==='group'&&<button type="button" className="cw-space-project" onClick={()=>navigate('/spaces/'+c.id)}>{tr("Пространство проекта")}</button>}</article>)}</div>{!spaces.length&&<p className="cw-work-empty">{tr("Нет активных пространств этого типа.")}</p>}{spaces.length>12&&<button type="button" className="cw-work-clear" onClick={()=>navigate('/')}>{tr("Все чаты")}</button>}</section>
 </div>
}
