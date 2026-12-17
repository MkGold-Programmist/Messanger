import { tr } from '../../lib/i18n.js'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { duration, dueLabel, TASK_STATUS, timeAgo, workChanged } from '../../lib/work'
import { Avatar, Button, IconButton, inputClass, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import RichText from '../chat/RichText'
import TaskForm from './TaskForm'
import { Drawer, DrawerHead, PersonChip, Pill } from './ui'

// Таймер учёта времени: тикает только у того, кто его запустил.
const LiveTimer = ({ task }) => {
  const [extra, setExtra] = useState(0)
  useEffect(() => {
    if (!task.timer_running) return
    const started = Date.now()
    const id = setInterval(() => setExtra(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => {
      clearInterval(id)
      setExtra(0)
    }
  }, [task.timer_running, task.time_spent])
  return <span className="tabular-nums">{duration(task.time_spent + extra, true)}</span>
}

const ROLE = { creator: 'постановщик', responsible: 'исполнитель', accomplice: 'соисполнитель', auditor: 'наблюдатель' }

const TaskCard = ({ taskId, onClose, onChanged }) => {
  const { toast } = useApp()
  const navigate = useNavigate()
  const [task, setTask] = useState(null)
  const [error, setError] = useState(null)
  const [comment, setComment] = useState('')
  const [returning, setReturning] = useState(false)
  const [newCheck, setNewCheck] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(null)
  const feedEnd = useRef(null)

  useEffect(() => {
    let alive = true
    setTask(null)
    setError(null)
    api
      .get(`/api/tasks/${taskId}`)
      .then((t) => {
        if (!alive) return
        setTask(t)
        workChanged() // карточку открыли — «новая» больше не новая
      })
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [taskId])

  const apply = (t) => {
    setTask(t)
    onChanged?.(t)
    workChanged()
  }

  const run = async (key, fn) => {
    setBusy(key)
    try {
      apply(await fn())
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(null)
    }
  }

  const act = (action, extra) => run(action, () => api.post(`/api/tasks/${taskId}/status`, { action, ...extra }))

  const send = () => {
    const text = comment.trim()
    if (!text) return
    if (returning) {
      act('return', { comment: text }).then(() => setReturning(false))
    } else {
      run('comment', () => api.post(`/api/tasks/${taskId}/comments`, { text }))
    }
    setComment('')
    setTimeout(() => feedEnd.current?.scrollIntoView({ behavior: 'smooth' }), 150)
  }

  const remove = async () => {
    if (!window.confirm(tr("Удалить задачу? Это действие нельзя отменить."))) return
    try {
      await api.del(`/api/tasks/${taskId}`)
      workChanged()
      onChanged?.(null, taskId)
      onClose()
      toast(tr("Задача удалена"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const st = task && TASK_STATUS[task.status]
  const can = task?.can || {}
  const checklist = task?.checklist || []
  const progress = checklist.length ? Math.round((checklist.filter((c) => c.done).length / checklist.length) * 100) : 0

  return (
    <Drawer open onClose={onClose} label={tr("Карточка задачи")} width="md:w-[620px]">
      <DrawerHead
        onClose={onClose}
        actions={
          task && (
            <>
              {can.edit && <IconButton icon="edit" label={tr("Редактировать")} onClick={() => setEditing(true)} />}
              {can.delete && <IconButton icon="trash" label={tr("Удалить задачу")} onClick={remove} />}
            </>
          )
        }
      >
        <p className="text-[13px] text-muted font-semibold">{tr("Задача №")}{taskId}</p>
      </DrawerHead>

      {!task ? (
        <div className="flex-1 grid place-items-center">{error ? <p className="text-danger text-sm px-6 text-center">{error}</p> : <Spinner />}</div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto">
            <div className="px-5 pt-4 pb-2">
              <div className="flex items-center gap-2 flex-wrap mb-2">
                <Pill color={st.dot}>{st.label}</Pill>
                {task.high_priority && <Pill color="#d71f2b">{tr("🔥 Важная")}</Pill>}
                {task.overdue && <Pill color="#d71f2b" solid>{tr("Просрочена")}</Pill>}
                {task.require_review && <Pill color="#8a7f81">{tr("С контролем")}</Pill>}
              </div>
              <h2 className="font-display font-bold text-[21px] leading-snug break-words">{task.title}</h2>
              {task.my_roles.length > 0 && <p className="text-[12.5px] text-muted mt-1">{tr("Вы —")} {task.my_roles.map((r) => ROLE[r]).join(', ')}</p>}

              {/* Кнопки жизненного цикла */}
              <div className="flex flex-wrap gap-2 mt-4">
                {can.start && (
                  <Button onClick={() => act('start')} loading={busy === 'start'}>
                    <Icon name="play" className="w-4 h-4" /> {tr("Начать")}
                  </Button>
                )}
                {can.complete && (
                  <Button onClick={() => act('complete')} loading={busy === 'complete'} variant={can.start ? 'soft' : 'primary'}>
                    <Icon name="check" className="w-4 h-4" /> {tr("Завершить")}
                  </Button>
                )}
                {can.approve && (
                  <>
                    <Button onClick={() => act('approve')} loading={busy === 'approve'}>
                      <Icon name="checks" className="w-4 h-4" /> {tr("Принять работу")}
                    </Button>
                    <Button variant="soft" onClick={() => setReturning(true)}>
                      {tr("Вернуть на доработку")}
                    </Button>
                  </>
                )}
                {can.pause && (
                  <Button variant="soft" onClick={() => act('pause')} loading={busy === 'pause'}>
                    <Icon name="pause" className="w-4 h-4" /> {tr("Приостановить")}
                  </Button>
                )}
                {can.defer && (
                  <Button variant="ghost" onClick={() => act('defer')} loading={busy === 'defer'}>
                    {tr("Отложить")}
                  </Button>
                )}
                {can.renew && (
                  <Button variant="soft" onClick={() => act('renew')} loading={busy === 'renew'}>
                    <Icon name="refresh" className="w-4 h-4" /> {tr("Возобновить")}
                  </Button>
                )}
              </div>
            </div>

            {/* Свойства */}
            <dl className="mx-5 my-3 rounded-2xl border border-line divide-y divide-line text-[14px]">
              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <dt className="w-32 shrink-0 text-muted">{tr("Крайний срок")}</dt>
                <dd className={`font-semibold ${task.overdue ? 'text-danger' : ''}`}>{dueLabel(task.deadline)}</dd>
              </div>
              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <dt className="w-32 shrink-0 text-muted">{tr("Постановщик")}</dt>
                <dd className="min-w-0">{task.creator && <PersonChip user={task.creator} />}</dd>
              </div>
              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <dt className="w-32 shrink-0 text-muted">{tr("Исполнитель")}</dt>
                <dd className="min-w-0">{task.responsible && <PersonChip user={task.responsible} />}</dd>
              </div>
              {task.accomplices.length > 0 && (
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                  <dt className="w-32 shrink-0 text-muted pt-1">{tr("Соисполнители")}</dt>
                  <dd className="flex flex-wrap gap-1.5 min-w-0">{task.accomplices.map((u) => <PersonChip key={u.id} user={u} />)}</dd>
                </div>
              )}
              {task.auditors.length > 0 && (
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                  <dt className="w-32 shrink-0 text-muted pt-1">{tr("Наблюдатели")}</dt>
                  <dd className="flex flex-wrap gap-1.5 min-w-0">{task.auditors.map((u) => <PersonChip key={u.id} user={u} />)}</dd>
                </div>
              )}
              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <dt className="w-32 shrink-0 text-muted">{tr("Затрачено")}</dt>
                <dd className="flex items-center gap-3 font-semibold">
                  <LiveTimer task={task} />
                  {(task.timer_mine || (!task.timer_running && task.my_roles.some((r) => r === 'responsible' || r === 'accomplice'))) &&
                    task.status !== 'done' && (
                      <button
                        type="button"
                        onClick={() => run('timer', () => api.post(`/api/tasks/${taskId}/timer`, { action: task.timer_mine ? 'stop' : 'start' }))}
                        className={`h-7 px-2.5 rounded-full text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                          task.timer_mine ? 'bg-accent text-accent-fg' : 'bg-raised border border-line hover:bg-hover'
                        }`}
                      >
                        <Icon name={task.timer_mine ? 'stop' : 'play'} className="w-3 h-3" />
                        {task.timer_mine ? tr("Стоп") : tr("Таймер")}
                      </button>
                    )}
                  {task.timer_running && !task.timer_mine && <span className="text-[12px] text-muted font-normal">{tr("идёт у коллеги")}</span>}
                </dd>
              </div>
              {task.source && (
                <div className="flex items-center gap-3 px-3.5 py-2.5">
                  <dt className="w-32 shrink-0 text-muted">{tr("Источник")}</dt>
                  <dd>
                    <button
                      type="button"
                      onClick={() => navigate(`/c/${task.source.chat_id}?m=${task.source.message_id}`)}
                      className="text-accent-ink font-semibold inline-flex items-center gap-1 cursor-pointer hover:underline"
                    >
                      <Icon name="chat" className="w-4 h-4" /> {tr("Сообщение в чате")}
                    </button>
                  </dd>
                </div>
              )}
              {task.deal_id && (
                <div className="flex items-center gap-3 px-3.5 py-2.5">
                  <dt className="w-32 shrink-0 text-muted">{tr("Сделка")}</dt>
                  <dd>
                    <button type="button" onClick={() => navigate(`/crm/${task.deal_id}`)} className="text-accent-ink font-semibold inline-flex items-center gap-1 cursor-pointer hover:underline">
                      <Icon name="briefcase" className="w-4 h-4" /> {tr("Открыть сделку")}
                    </button>
                  </dd>
                </div>
              )}
            </dl>

            {task.description && (
              <section className="px-5 py-2">
                <h3 className="text-[13px] font-bold text-muted mb-1.5">{tr("Описание")}</h3>
                <div className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                  <RichText text={task.description} />
                </div>
              </section>
            )}

            {/* Чек-лист */}
            <section className="px-5 py-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-[13px] font-bold text-muted">{tr("Чек-лист")}</h3>
                {checklist.length > 0 && (
                  <span className="text-[12px] text-muted font-semibold">
                    {checklist.filter((c) => c.done).length} {tr("из")} {checklist.length}
                  </span>
                )}
              </div>
              {checklist.length > 0 && (
                <div className="h-1.5 rounded-full bg-raised overflow-hidden mb-2">
                  <div className="h-full bg-ok transition-all" style={{ width: `${progress}%` }} />
                </div>
              )}
              <ul className="space-y-0.5">
                {checklist.map((c) => (
                  <li key={c.id} className="group flex items-center gap-2.5 px-1.5 py-1.5 rounded-lg hover:bg-hover">
                    <button
                      type="button"
                      onClick={() => run(`c${c.id}`, () => api.patch(`/api/tasks/${taskId}/checklist/${c.id}`, { done: !c.done }))}
                      className={`w-5 h-5 rounded-md border-2 grid place-items-center shrink-0 cursor-pointer transition ${c.done ? 'bg-ok border-ok text-white' : 'border-line hover:border-ok'}`}
                      aria-label={c.done ? tr("Снять отметку") : tr("Отметить выполненным")}
                    >
                      {c.done && <Icon name="check" className="w-3.5 h-3.5" strokeWidth={3} />}
                    </button>
                    <span className={`flex-1 text-[14.5px] break-words ${c.done ? 'line-through text-muted' : ''}`}>{c.text}</span>
                    {can.edit && (
                      <button
                        type="button"
                        onClick={() => run(`d${c.id}`, () => api.del(`/api/tasks/${taskId}/checklist/${c.id}`))}
                        className="opacity-0 group-hover:opacity-100 text-faint hover:text-danger cursor-pointer"
                        aria-label={tr("Удалить пункт")}
                      >
                        <Icon name="x" className="w-4 h-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <form
                className="flex gap-2 mt-1.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  const t = newCheck.trim()
                  if (!t) return
                  run('addcheck', () => api.post(`/api/tasks/${taskId}/checklist`, { text: t }))
                  setNewCheck('')
                }}
              >
                <input className={`${inputClass} !h-9 text-[14px]`} placeholder={tr("+ Добавить пункт")} value={newCheck} onChange={(e) => setNewCheck(e.target.value)} maxLength={300} />
              </form>
            </section>

            {/* Лента: комментарии и история */}
            <section className="px-5 py-3 pb-6">
              <h3 className="text-[13px] font-bold text-muted mb-3">{tr("Обсуждение и история")}</h3>
              <ol className="space-y-3">
                {task.feed.map((f) =>
                  f.kind === 'system' ? (
                    <li key={f.id} className="flex items-center gap-2 text-[12.5px] text-muted pl-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-faint shrink-0" />
                      <span className="flex-1">
                        {f.author && <b className="font-semibold text-fg/80">{f.author.display_name}</b>} {f.text}
                      </span>
                      <span className="shrink-0 text-faint">{timeAgo(f.created_at)}</span>
                    </li>
                  ) : (
                    <li key={f.id} className="flex gap-2.5">
                      <Avatar src={f.author?.avatar} name={f.author?.display_name} id={f.author?.id} size={32} />
                      <div className="flex-1 min-w-0 bg-raised rounded-2xl rounded-tl-md px-3 py-2">
                        <p className="text-[13px]">
                          <b>{f.author?.display_name}</b> <span className="text-faint">· {timeAgo(f.created_at)}</span>
                        </p>
                        <div className="text-[14.5px] whitespace-pre-wrap break-words mt-0.5">
                          <RichText text={f.text} />
                        </div>
                      </div>
                    </li>
                  ),
                )}
              </ol>
              <div ref={feedEnd} />
            </section>
          </div>

          <form
            className="shrink-0 border-t border-line p-3 safe-bottom"
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
          >
            {returning && (
              <p className="flex items-center gap-2 text-[13px] text-accent-ink font-semibold mb-2">
                {tr("Что нужно доработать?")}
                <button type="button" className="ml-auto text-muted cursor-pointer" onClick={() => setReturning(false)}>
                  {tr("Отмена")}
                </button>
              </p>
            )}
            <div className="flex gap-2">
              <input
                className={inputClass}
                placeholder={returning ? tr("Опишите замечания") : tr("Комментарий")}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={4000}
                autoFocus={returning}
                aria-label={tr("Комментарий к задаче")}
              />
              <Button type="submit" disabled={!comment.trim()} loading={busy === 'comment' || busy === 'return'} className="!px-3">
                <Icon name="send" />
              </Button>
            </div>
          </form>
        </>
      )}
      {editing && task && <TaskForm open task={task} onClose={() => setEditing(false)} onSaved={apply} />}
    </Drawer>
  )
}

export default TaskCard
