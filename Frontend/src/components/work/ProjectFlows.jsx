import { getLocale, tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'

const actions = { notify: 'Сообщение в обсуждении', task: 'Создать задачу', calendar: 'Добавить в календарь' }
const states = { pending: 'На согласовании', approved: 'Согласовано', rejected: 'Отклонено' }
const input = 'bg-raised border border-line rounded-lg p-2 w-full'
const button = 'rounded-lg border border-line px-3 py-2 font-semibold disabled:opacity-50'

export default function ProjectFlows({ chat }) {
  const { user } = useApp()
  const path = '/api/projects/' + chat.id + '/flows'
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [steps, setSteps] = useState([''])
  const [selected, setSelected] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    api.get(path, {}, {signal: controller.signal}).then(setData)
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [path, revision])
  async function submit(endpoint, body, form) {
    setBusy(true)
    setError('')
    try {
      await api.post(path + endpoint, body)
      form.reset()
      if (endpoint === '/templates') setSteps([''])
      setRevision(r => r + 1)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const person = id => chat.members.find(m => m.id === id)?.display_name || 'Бывший участник'
  const template = data?.templates.find(t => String(t.id) === selected)
  return <section className="grid gap-5">
    {error && <p role="alert">{error} <button onClick={() => setRevision(r => r + 1)}>{tr("Обновить")}</button></p>}
    {['owner', 'admin'].includes(chat.my_role) && <details><summary className="font-semibold cursor-pointer">{tr("Создать маршрут согласования")}</summary>
      <form className="grid gap-3 mt-3" onSubmit={e => {
        e.preventDefault()
        const form = e.currentTarget
        const values = new FormData(form)
        submit('/templates', { name: values.get('name'), action: values.get('action'), approvers: steps }, form)
      }}>
        <label>{tr("Название маршрута")}<input className={input} name="name" required maxLength={160}/></label>
        {steps.map((v, i) => <label key={i}>{tr("Согласующий · шаг")} {i + 1}
          <select className={input} required value={v} onChange={e => setSteps(steps.map((id, pos) => pos === i ? e.target.value : id))}>
            <option value="">{tr("Выберите участника")}</option>{chat.members.map(m => <option key={m.id} value={m.id} disabled={steps.includes(m.id) && m.id !== v}>{m.display_name}</option>)}
          </select></label>)}
        <div className="flex gap-2"><button className={button} type="button" disabled={steps.length >= Math.min(chat.members.length - 1, 12)} onClick={() => setSteps([...steps, ''])}>{tr("Добавить шаг")}</button>
          {steps.length > 1 && <button type="button" onClick={() => setSteps(steps.slice(0, -1))}>{tr("Убрать шаг")}</button>}</div>
        <label>{tr("После согласования")}<select className={input} name="action">{Object.entries(actions).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
        <button className={button} disabled={busy}>{tr("Сохранить маршрут")}</button>
      </form></details>}
    {data?.templates.length > 0 && <form className="grid gap-3" onSubmit={e => {
      e.preventDefault()
      const form = e.currentTarget
      const values = new FormData(form)
      const body = { template_id: Number(selected), description: values.get('description') }
      if (template.action === 'calendar') {
        body.starts_at = new Date(values.get('start')).toISOString()
        body.ends_at = new Date(values.get('end')).toISOString()
      }
      submit('/runs', body, form)
    }}>
      <label>{tr("Новая заявка")}<select className={input} required value={selected} onChange={e => setSelected(e.target.value)}>
        <option value="">{tr("Выберите маршрут")}</option>{data.templates.map(t => <option key={t.id} value={t.id} disabled={t.approvers.includes(user.id)}>{t.name}</option>)}</select></label>
      {template && <><p>{template.approvers.map(person).join(' → ')} → {actions[template.action]}</p>
        <label>{tr("Описание и причина")}<textarea name="description" className={input} required maxLength={500}/></label>
        {template.action === 'calendar' && <><label>{tr("Начало")}<input className={input} type="datetime-local" name="start" required/></label><label>{tr("Окончание")}<input className={input} type="datetime-local" name="end" required/></label></>}
        <button className={button} disabled={busy}>{tr("Отправить на согласование")}</button></>}
    </form>}
    <h2 className="font-display font-bold">{tr("Журнал решений")}</h2>
    {data && !data.runs.length && <p>{tr("Пока нет заявок.")}</p>}
    {data?.runs.map(r => {
      const t = data.templates.find(item => item.id === r.template_id)
      const next = t.approvers[r.step]
      return <article key={r.id} className="grid gap-2 p-3 border border-line rounded-xl">
        <h3 className="font-bold">{r.description}</h3><p>{t.name} · {states[r.state]} · {person(r.owner_id)}</p>
        {r.state === 'pending' && <p>{tr("Ожидает решения ·")} {person(next)}</p>}
        {r.history.map((h, i) => <p key={i}>{new Date(h.at).toLocaleString(getLocale())} · {person(h.user_id)} · {h.approved ? tr("Согласовано") : tr("Отклонено")} {h.reason}</p>)}
        {r.message_id && <Link className="underline" to={'/c/' + chat.id + '?m=' + r.message_id}>{tr("Исходная заявка")}</Link>}
        {r.task_id && <Link className="underline" to={'/tasks/' + r.task_id}>{tr("Созданная задача")}</Link>}
        {r.event_id && <Link className="underline" to="/calendar" state={{openEvent: r.event_id}}>{tr("Событие в календаре")}</Link>}
        {r.state === 'pending' && next === user.id && <form className="grid gap-2" onSubmit={e => {
          e.preventDefault()
          const form = e.currentTarget
          submit('/runs/' + r.id + '/decision', { step: r.step, approve: e.nativeEvent.submitter?.value === 'yes', reason: new FormData(form).get('reason') }, form)
        }}>
          <label>{tr("Комментарий к решению")}<input className={input} name="reason" maxLength={500}/></label>
          <div className="flex gap-2"><button className={button} value="yes" disabled={busy}>{tr("Согласовать")}</button><button className={button} value="no" disabled={busy}>{tr("Отклонить")}</button></div>
        </form>}
      </article>
    })}
  </section>
}
