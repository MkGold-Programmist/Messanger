import { getLocale, tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'

export default function FocusAgenda() {
  const [day, setDay] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api.get('/api/work/today', {}, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setDay(result) })
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [])
  return <section className="cw-resume" aria-label={tr("Сегодня")}>
    <div className="cw-resume-heading"><h2>{tr("Сегодня")}</h2><Link to="/work">{tr("Рабочий центр →")}</Link></div>
    {error ? <p role="alert">{error}</p> : !day ? <p role="status">{tr("Загружаем расписание…")}</p> : <>
      {day.events.slice(0, 3).map(e => <Link className="cw-resume-row" key={'event-' + e.id} to="/calendar" state={{openEvent: e.id}}>
        <time dateTime={e.starts_at}>{e.all_day ? tr("Весь день") : new Date(e.starts_at).toLocaleTimeString(getLocale(), {hour: '2-digit', minute: '2-digit'})}</time><span>{e.title}</span>
      </Link>)}
      {day.tasks.hot.slice(0, 3).map(t => <Link className="cw-resume-row" key={'task-' + t.id} to={'/tasks/' + t.id}>
        <span className={t.overdue ? 'text-danger' : 'text-muted'}>{t.overdue ? tr("Просрочено") : tr("К сроку")}</span><span>{t.title}</span>
      </Link>)}
      {!day.events.length && !day.tasks.hot.length && <p>{tr("На сегодня нет встреч и срочных задач.")}</p>}
    </>}
  </section>
}
