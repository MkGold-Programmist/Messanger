import { getLocale, tr } from '../../lib/i18n.js'
import {useEffect,useState} from 'react'
import {useNavigate} from 'react-router-dom'
import {api} from '../../lib/api'
import {useApp} from '../../context/AppContext'
import {useChats} from '../../context/ChatsContext'
import {Button,Modal,Spinner,inputClass} from '../ui/kit'
import Icon from '../ui/Icon'
import DealsPanel from '../chat/DealsPanel'
import {PeopleField} from './ui'
import {duration,ymd,addDays} from '../../lib/work'
import {weeklySummary,projectSummary} from '../../lib/workTools'

const tools=[
 ['time','timer','Учёт времени','Таймеры задач и личный табель'],
 ['approvals','stamp','Согласования','Входящие и отправленные запросы'],
 ['wiki','book','База знаний','Инструкции, регламенты и документы'],
 ['service','tasks','Сервисные заявки','IT, HR, финансы и офис'],
 ['absence','calendar','График сотрудников','Отпуска и командировки'],
 ['report','chart','Недельный отчёт','Итоги и открытые задачи'],
 ['projects','board','Проекты','Прогресс задач по группам'],
 ['routines','activity','Повторяющиеся задачи','Автоматизация личных дел'],
 ['docs','file','Документы','Файлы доступных командных чатов'],
]
function useLoad(path,params){
 const [result,setResult]=useState({data:null,error:null})
 const [version,setVersion]=useState(0)
 const query=JSON.stringify(params||{})
 useEffect(()=>{let live=true;api.get(path,JSON.parse(query)).then(data=>{if(live)setResult({data,error:null})}).catch(e=>{if(live)setResult({data:null,error:e.message})});return()=>{live=false}},[path,query,version])
 return {...result,reload:()=>setVersion(v=>v+1)}
}
function LoadState({result,children}){
 if(result.error)return <div className="cw-tool-empty" role="alert">{result.error}<Button variant="soft" onClick={result.reload}>{tr("Повторить")}</Button></div>
 if(result.data===null)return <div className="p-6 grid place-items-center"><Spinner/></div>
 return children(result.data)
}
function TimeTool(){
 const navigate=useNavigate(),{toast}=useApp()
 const tasks=useLoad('/api/tasks',{scope:'doing',include_done:false}),report=useLoad('/api/timeman/report')
 const [busy,setBusy]=useState(null)
 const run=async t=>{if(busy)return;setBusy(t.id);try{await api.post('/api/tasks/'+t.id+'/timer',{action:t.timer_mine?'stop':'start'});tasks.reload()}catch(e){toast(e.message,'error')}finally{setBusy(null)}}
 return <div className="cw-tool-stack"><LoadState result={report}>{r=><div className="cw-tool-metric"><strong>{duration(r.total_seconds)}</strong><span>{tr("Учтено в табеле за месяц ·")} {r.days_worked} {tr("рабочих дней")}</span></div>}</LoadState><p className="text-sm text-muted">{tr("Время задач отражает общий накопленный таймер задачи, не персональный табель.")}</p><LoadState result={tasks}>{rows=><div className="cw-tool-list">{rows.length?rows.map(t=><div key={t.id}><button type="button" onClick={()=>navigate('/tasks/'+t.id)}>{t.title}<small>{duration(t.time_spent)}{t.timer_running?tr(" · Таймер работает"):''}</small></button><Button variant="soft" disabled={busy!==null||(!t.timer_mine&&t.timer_running)} onClick={()=>run(t)}>{t.timer_mine?tr("Стоп"):tr("Старт")}</Button></div>):<p className="text-muted">{tr("Нет открытых задач.")}</p>}</div>}</LoadState></div>
}
function ServiceTool(){
 const {toast}=useApp(),navigate=useNavigate()
 const [kind,setKind]=useState('IT'),[title,setTitle]=useState(''),[description,setDescription]=useState(''),[person,setPerson]=useState(null),[busy,setBusy]=useState(false)
 const submit=async e=>{e.preventDefault();if(busy||!title.trim()||!person)return;setBusy(true);try{const t=await api.post('/api/tasks',{title:'['+kind+'] '+title.trim(),description:description.trim(),responsible_id:person.id,require_review:true});toast(tr("Заявка создана"));navigate('/tasks/'+t.id)}catch(e){toast(e.message,'error')}finally{setBusy(false)}}
 return <form className="cw-tool-stack" onSubmit={submit}><p className="text-sm text-muted">{tr("Заявка создаётся как обычная задача с контролем результата. Выберите сотрудника ответственного отдела.")}</p><label>{tr("Отдел")}<select className={inputClass} value={kind} onChange={e=>setKind(e.target.value)}>{['IT','HR','Финансы','Офис','Другое'].map(x=><option key={x}>{x}</option>)}</select></label><label>{tr("Тема")}<input className={inputClass} maxLength={220} value={title} onChange={e=>setTitle(e.target.value)} required/></label><label>{tr("Описание")}<textarea className={inputClass} rows={3} maxLength={8000} value={description} onChange={e=>setDescription(e.target.value)}/></label><PeopleField single label={tr("Ответственный")} value={person} onChange={setPerson}/><Button type="submit" disabled={!person||!title.trim()||busy} loading={busy}>{tr("Отправить заявку")}</Button></form>
}
function AbsenceTool(){
 const {toast}=useApp(),[month,setMonth]=useState(()=>ymd(new Date()).slice(0,7)),[kind,setKind]=useState('vacation'),[start,setStart]=useState(''),[end,setEnd]=useState(''),[busy,setBusy]=useState(false)
 const result=useLoad('/api/absences',{month})
 const save=async e=>{e.preventDefault();if(busy||!start||!end||end<start)return;setBusy(true);try{await api.post('/api/absences',{kind,start_date:start,end_date:end});setStart('');setEnd('');result.reload();toast(tr("График обновлён"))}catch(e){toast(e.message,'error')}finally{setBusy(false)}}
 return <div className="cw-tool-stack"><label>{tr("Месяц")}<input type="month" className={inputClass} value={month} onChange={e=>setMonth(e.target.value)}/></label><LoadState result={result}>{rows=><div className="cw-tool-list">{rows.map(a=><div key={a.id}><span>{a.user?.display_name} · {a.label}<small>{a.start_date} — {a.end_date}</small></span>{a.can_delete&&<button type="button" className="text-danger" onClick={async()=>{if(!window.confirm(tr("Удалить отметку?")))return;try{await api.del('/api/absences/'+a.id);result.reload()}catch(e){toast(e.message,'error')}}}>{tr("Удалить")}</button>}</div>)}{!rows.length&&<p className="text-muted">{tr("Нет отметок за месяц.")}</p>}</div>}</LoadState><form className="cw-tool-stack" onSubmit={save}><h3 className="font-semibold">{tr("Моё отсутствие")}</h3><select aria-label={tr("Вид отсутствия")} className={inputClass} value={kind} onChange={e=>setKind(e.target.value)}>{[['vacation','Отпуск'],['sick','Больничный'],['trip','Командировка'],['dayoff','Отгул'],['remote','Удалённо']].map(([id,label])=><option key={id} value={id}>{label}</option>)}</select><div className="cw-tool-dates"><label>{tr("С")}<input type="date" className={inputClass} value={start} onChange={e=>setStart(e.target.value)} required/></label><label>{tr("По")}<input type="date" className={inputClass} min={start} value={end} onChange={e=>setEnd(e.target.value)} required/></label></div><Button type="submit" loading={busy} disabled={busy||!start||!end||end<start}>{tr("Добавить отметку")}</Button></form></div>
}
function ReportTool(){
 const {toast,workspace}=useApp(),tasks=useLoad('/api/tasks',{scope:'doing'})
 const [start,setStart]=useState(()=>ymd(addDays(new Date(),-6)))
 const [end]=useState(()=>ymd(new Date()))
 return <div className="cw-tool-stack"><label>{tr("Начало периода")}<input type="date" className={inputClass} value={start} max={end} onChange={e=>setStart(e.target.value)}/></label><LoadState result={tasks}>{rows=>{const report=weeklySummary(rows,start,end);return <><p className="text-xs text-muted">{tr("По доступным задачам (до 500). Завершённые задачи отобраны по дате закрытия; открытые отражают текущий статус.")}</p><textarea className={inputClass} rows={12} readOnly value={report}/>{!workspace?.secure_mode&&<Button onClick={async()=>{try{await navigator.clipboard.writeText(report);toast(tr("Отчёт скопирован"))}catch(e){toast(e.message,'error')}}}>{tr("Скопировать отчёт")}</Button>}</>}}</LoadState></div>
}
function ProjectTool({chat}){
 const result=useLoad('/api/tasks',{scope:'project',project_chat_id:chat.id})
 const navigate=useNavigate()
 return <LoadState result={result}>{rows=>{const s=projectSummary(rows);return <div className="cw-tool-stack"><div className="cw-tool-metric"><strong>{s.percent}%</strong><span>{tr("Выполнено")} {s.done} {tr("из")} {s.total} {tr("· просрочено")} {s.overdue}</span><progress max={100} value={s.percent}/></div><p className="text-xs text-muted">{tr("По доступным задачам проекта (до 500).")}</p><Button onClick={()=>navigate('/tasks?project='+chat.id+'&title='+encodeURIComponent(chat.title||''))}>{tr("Открыть проект")}</Button></div>}}</LoadState>
}
function DocsTool({chat}){
 const result=useLoad('/api/chats/'+chat.id),navigate=useNavigate(),[q,setQ]=useState('')
 return <div className="cw-tool-stack"><input className={inputClass} placeholder={tr("Название документа")} aria-label={tr("Поиск документов")} value={q} onChange={e=>setQ(e.target.value)}/><LoadState result={result}>{d=>{const files=(d.files||[]).filter(f=>!(/^(image|video|audio)\//.test(f.mime||''))&&(f.name||'').toLocaleLowerCase('ru').includes(q.trim().toLocaleLowerCase('ru')));return <div className="cw-tool-list">{files.map(f=><div key={f.id+':'+f.message_id}><button type="button" onClick={()=>navigate('/c/'+chat.id+'?m='+f.message_id)}>{f.name}<small>{tr("Перейти к исходному сообщению")}</small></button></div>)}{!files.length&&<p className="text-muted">{tr("Нет подходящих документов.")}</p>}</div>}}</LoadState></div>
}
function SpaceTool({docs=false}){
 const {chats}=useChats(),[id,setId]=useState('')
 const spaces=chats.filter(c=>c.type==='group'||(docs&&c.type==='channel')),chat=spaces.find(c=>c.id===id)
 return <div className="cw-tool-stack"><label>{tr("Командное пространство")}<select className={inputClass} value={id} onChange={e=>setId(e.target.value)}><option value="">{tr("Выберите пространство")}</option>{spaces.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>{chat&&(docs?<DocsTool key={id} chat={chat}/>:<ProjectTool key={id} chat={chat}/>)}</div>
}
function RoutineTool(){
 const {toast}=useApp(),result=useLoad('/api/work/routines'),[title,setTitle]=useState(''),[days,setDays]=useState(7),[busy,setBusy]=useState(false)
 const sync=async()=>{const r=await api.post('/api/work/routines/sync');result.reload();window.dispatchEvent(new Event('bastion:work'));return r.created}
 const add=async e=>{e.preventDefault();if(busy||!title.trim())return;setBusy(true);try{await api.post('/api/work/routines',{title:title.trim(),interval_days:days});setTitle('');await sync();toast(tr("Правило добавлено"))}catch(e){toast(e.message,'error');result.reload()}finally{setBusy(false)}}
 return <div className="cw-tool-stack"><p className="text-sm text-muted">{tr("Личные задачи создаются при открытии раздела «Работа» или обновлении правил. Пропущенные периоды не создают очередь дублей.")}</p><form className="cw-tool-stack" onSubmit={add}><input className={inputClass} value={title} maxLength={250} onChange={e=>setTitle(e.target.value)} placeholder={tr("Например, подготовить отчёт")} aria-label={tr("Название регулярной задачи")}/><label>{tr("Период")}<select className={inputClass} value={days} onChange={e=>setDays(Number(e.target.value))}>{[[1,'Ежедневно'],[7,'Еженедельно'],[14,'Раз в две недели'],[30,'Каждые 30 дней']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><Button type="submit" disabled={!title.trim()||busy} loading={busy}>{tr("Создать правило")}</Button></form><Button variant="soft" disabled={busy} onClick={async()=>{setBusy(true);try{toast('Создано задач: '+await sync())}catch(e){toast(e.message,'error')}finally{setBusy(false)}}}>{tr("Проверить расписание")}</Button><LoadState result={result}>{rows=><div className="cw-tool-list">{rows.map(r=><div key={r.id}><span>{r.title}<small>{tr("Каждые")} {r.interval_days} {tr("дн. ·")} {new Date(r.next_at).toLocaleString(getLocale())}</small></span><button type="button" className="text-danger" onClick={async()=>{if(!window.confirm(tr("Остановить правило? Созданные задачи останутся.")))return;try{await api.del('/api/work/routines/'+r.id);result.reload()}catch(e){toast(e.message,'error')}}}>{tr("Удалить")}</button></div>)}</div>}</LoadState></div>
}
export default function WorkTools(){
 const navigate=useNavigate(),{pending}=useChats(),[active,setActive]=useState(null)
 const item=tools.find(t=>t[0]===active)
 return <section className="cw-work-panel cw-work-tools"><header><h3>{tr("Инструменты компании")}</h3><span>{tr("Рабочее пространство")}</span></header><div className="cw-tool-grid">{tools.map(([id,icon,label,desc])=><button key={id} type="button" onClick={()=>id==='wiki'?navigate('/wiki'):setActive(id)}><span className="cw-work-icon"><Icon name={icon}/></span><strong>{label}</strong><small>{desc}</small></button>)}</div><Modal open={!!item} title={item?.[2]||''} onClose={()=>setActive(null)} wide>{active==='time'?<TimeTool/>:active==='approvals'?<DealsPanel pending={pending} onOpen={(cid,mid)=>navigate('/c/'+cid+'?m='+mid)}/>:active==='service'?<ServiceTool/>:active==='absence'?<AbsenceTool/>:active==='report'?<ReportTool/>:active==='projects'?<SpaceTool key="projects"/>:active==='docs'?<SpaceTool key="docs" docs/>:active==='routines'?<RoutineTool/>:null}</Modal></section>
}
