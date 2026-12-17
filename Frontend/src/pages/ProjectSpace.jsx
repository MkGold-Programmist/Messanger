import { getLocale, tr } from '../lib/i18n.js'
import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { TASK_STATUS } from '../lib/work'
import { Spinner } from '../components/ui/kit'

import ProjectFlows from '../components/work/ProjectFlows'
import './projectSpace.css'

const tabs = { tasks: 'Задачи', files: 'Документы', events: 'Календарь', members: 'Участники', flows: 'Согласования', memory: 'Память проекта' }

function Memory({ id }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function ask(event) {
    event.preventDefault()
    if (busy || !question.trim()) return
    setBusy(true)
    setError('')
    setAnswer(null)
    try {
      setAnswer(await api.post('/api/ai/chats/' + id + '/memory', { question: question.trim() }))
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return <section>
    <form onSubmit={ask} className="grid gap-3">
      <label htmlFor="project-question">{tr("Вопрос по последним сообщениям проекта")}</label>
      <textarea id="project-question" maxLength={500} required className="bg-raised border border-line rounded-xl p-3" value={question} onChange={e => setQuestion(e.target.value)} />
      <button className="justify-self-start text-accent-ink font-bold" disabled={busy || !question.trim()}>{busy ? tr("Ищем ответ…") : tr("Спросить помощника")}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {answer && <div aria-live="polite" className="grid gap-3 mt-4"><p className="whitespace-pre-wrap">{answer.answer}</p>{answer.sources.map(s => <Link key={s.id} to={'/c/' + id + '?m=' + s.id} className="underline">{s.sender} · {s.excerpt}</Link>)}</div>}
  </section>
}

function Space({ id }) {
  const [params, setParams] = useSearchParams()
  const tab = Object.hasOwn(tabs, params.get('tab')) ? params.get('tab') : 'tasks'
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const opts = { signal: controller.signal }
    Promise.all([
      api.get('/api/chats/' + id, {}, opts),
      api.get('/api/tasks', { scope: 'project', project_chat_id: id }, opts),
      api.get('/api/calendar/agenda', {}, opts),
    ]).then(([chat, tasks, events]) => {
      if (!controller.signal.aborted) setData({ chat, tasks, events: events.filter(e => e.chat_id === id) })
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [id])
  if (error) return <p role="alert" className="p-6">{error}</p>
  if (!data) return <Spinner />
  const { chat, tasks, events } = data
  const done = tasks.filter(t => t.status === 'done').length
  const rows = {
    tasks: tasks.map(t => ({ key: t.id, text: t.title, detail: TASK_STATUS[t.status]?.label, href: '/tasks/' + t.id })),
    files: chat.files.map(f => ({ key: f.message_id, text: f.name, href: '/c/' + id + '?m=' + f.message_id })),
    members: chat.members.map(m => ({ key: m.id, text: m.display_name, detail: m.position })),
    events: events.map(e => ({ key: e.id, text: e.title, detail: new Date(e.starts_at).toLocaleString(getLocale()), href: '/calendar', state: { openEvent: e.id } })),
  }
  return <main className="cw-project flex-1 min-w-0 overflow-y-auto bg-bg p-4 sm:p-8">
    <div className="mx-auto max-w-4xl grid gap-5">
      <header className="grid gap-2"><Link className="text-muted text-sm" to="/work">{tr("← Командные пространства")}</Link>
        <h1 className="font-display text-3xl font-bold break-words">{chat.title}</h1>
        {chat.description && <p>{chat.description}</p>}
        <Link className="text-accent-ink" to={'/c/' + id}>{tr("Открыть обсуждение →")}</Link>
      </header>
      <div><label htmlFor="project-progress">{tr("Выполнено задач ·")} {done} {tr("из")} {tasks.length}</label><progress id="project-progress" className="block w-full mt-2" value={done} max={tasks.length || 1}/></div>
      <nav aria-label={tr("Разделы проекта")} className="flex gap-2 flex-wrap">{Object.entries(tabs).map(([key, title]) => <button key={key} type="button" aria-pressed={tab === key} className={'border border-line rounded-lg px-3 py-2 ' + (tab === key ? 'bg-accent-soft text-accent-ink' : 'bg-panel')} onClick={() => setParams({tab: key})}>{title}</button>)}</nav>
      <section className="bg-panel border border-line rounded-2xl p-4 grid gap-3">
        {tab === 'flows' ? <ProjectFlows chat={chat}/> : tab === 'memory' ? <Memory id={id}/> : <>
          {tab === 'events' && <p className="text-muted">{tr("Ваши встречи проекта на ближайшие семь дней")}</p>}
          {tab === 'tasks' && <Link className="text-accent-ink" to={'/tasks?project=' + id + '&title=' + encodeURIComponent(chat.title)}>{tr("Открыть доску задач →")}</Link>}
          {!rows[tab].length && <p className="text-muted">{tr("Пока нет записей.")}</p>}
          {rows[tab].map(row => <div className="border-b border-line py-2" key={row.key}>{row.href ? <Link className="font-semibold" to={row.href} state={row.state}>{row.text}</Link> : row.text}{row.detail && <small className="block text-muted">{row.detail}</small>}</div>)}
        </>}
      </section>
    </div>
  </main>
}

export default function ProjectSpace() {
  const { id } = useParams()
  return <Space key={id} id={id}/>
}
