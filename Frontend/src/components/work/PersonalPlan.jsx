import { tr } from '../../lib/i18n.js'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import Icon from '../ui/Icon'

export default function PersonalPlan({ userId }) {
  const [legacy] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('cw.dayplan.' + userId) || '[]')
      return Array.isArray(saved) ? saved.filter(i => typeof i?.text === 'string') : []
    } catch { return [] }
  })
  const [items, setItems] = useState([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { setItems(await api.get('/api/work/plan')); setError('') }
    catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    let active = true
    api.get('/api/work/plan').then(data => { if (active) setItems(data) })
      .catch(e => { if (active) setError(e.message) })
      .finally(() => { if (active) setLoading(false) })
    const refresh = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', refresh)
    return () => { active = false; document.removeEventListener('visibilitychange', refresh) }
  }, [load])
  const run = async (action) => {
    if (busy) return
    setBusy(true); setError('')
    try { await action() } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  const add = e => {
    e.preventDefault()
    if (!draft.trim()) return
    run(async () => {
      const item = await api.post('/api/work/plan', { text: draft.trim() })
      setItems(list => [...list, item]); setDraft('')
    })
  }
  const done = items.filter(i => i.done).length
  return <section className="cw-work-panel">
    <header><h3>{tr("Личный план")}</h3><span>{done}/{items.length}</span></header>
    <p className="text-xs text-muted">{tr("Ваши дела доступны на других устройствах.")}</p>
    {legacy.length > 0 && <details className="text-sm"><summary>{tr("Прежний план на этом устройстве (")}{legacy.length})</summary><ul>{legacy.map((i, n) => <li key={n}>{i.done ? '✓ ' : ''}{i.text}</li>)}</ul><p>{tr("Этот список сохранён локально. Нужные дела можно добавить в новый план.")}</p></details>}
    {error && <div role="alert" className="text-danger text-sm">{error} <button type="button" onClick={load}>{tr("Повторить загрузку")}</button></div>}
    {loading ? <p role="status">{tr("Загрузка плана…")}</p> : <>
      <progress className="cw-work-progress" max={Math.max(1, items.length)} value={done} aria-label={tr("Выполнение личного плана")}/>
      <form className="cw-work-add" onSubmit={add}>
        <input className="cw-work-input" value={draft} maxLength={180} onChange={e => setDraft(e.target.value)} placeholder={tr("Добавить дело")} aria-label={tr("Новое личное дело")} disabled={busy}/>
        <button type="submit" disabled={busy || !draft.trim()} aria-label={tr("Добавить дело")}><Icon name="plus"/></button>
      </form>
      <div className="cw-work-plan">{items.map(item => <div key={item.id}>
        <label><input type="checkbox" checked={item.done} disabled={busy} onChange={() => run(async () => {
          const saved = await api.patch('/api/work/plan/' + item.id, { done: !item.done })
          setItems(list => list.map(i => i.id === saved.id ? saved : i))
        })}/><span>{item.text}</span></label>
        <button type="button" disabled={busy} aria-label={'Удалить ' + item.text} onClick={() => run(async () => {
          await api.del('/api/work/plan/' + item.id)
          setItems(list => list.filter(i => i.id !== item.id))
        })}><Icon name="x" className="w-4 h-4"/></button>
      </div>)}</div>
      {!items.length && <p className="cw-work-empty">{tr("Добавьте первое дело на сегодня.")}</p>}
    </>}
  </section>
}
