import { tr } from '../lib/i18n.js'
import TabArt from '../components/ui/TabArt'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { addDays, dueLabel, planBucket, refreshCounters, TASK_STATUS, useWorkCounters, workChanged } from '../lib/work'
import { Avatar, Button, Empty, inputClass, Spinner } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import { AvatarStack, PageHeader, Segmented } from '../components/work/ui'
import WorkTabs from '../components/work/WorkTabs'
import Kanban from '../components/work/Kanban'
import TaskForm from '../components/work/TaskForm'
import TaskCard from '../components/work/TaskCard'

const SCOPES = [
  { id: 'mine', icon: 'user', get label() { return tr('Все мои') } },
  { id: 'doing', icon: 'activity', get label() { return tr('Делаю') } },
  { id: 'helping', icon: 'users', get label() { return tr('Помогаю') } },
  { id: 'created', icon: 'send', get label() { return tr('Поручил') } },
  { id: 'watching', icon: 'eye', get label() { return tr('Наблюдаю') } },
]

const VIEWS = [
  { id: 'list', get label() { return tr('Список') }, icon: 'list' },
  { id: 'board', get label() { return tr('Канбан') }, icon: 'board' },
  { id: 'plan', get label() { return tr('Мой план') }, icon: 'calendar' },
]

const BOARD = ['new', 'in_progress', 'review', 'done']

const PLAN = [
  { id: 'overdue', title: 'Просрочены', color: '#d71f2b' },
  { id: 'today', title: 'Сегодня', color: '#e0901b' },
  { id: 'tomorrow', title: 'Завтра', color: '#2f7de1' },
  { id: 'week', title: 'На этой неделе', color: '#8b5cf6' },
  { id: 'later', title: 'Позже', color: '#14a3b8' },
  { id: 'nodate', title: 'Без срока', color: '#ab9fa1' },
]

// Новый срок при переносе в колонку «Моего плана».
const planDeadline = (bucket) => {
  const d = new Date()
  d.setHours(18, 0, 0, 0)
  if (bucket === 'today') return d
  if (bucket === 'tomorrow') return addDays(d, 1)
  if (bucket === 'week') return addDays(d, 3)
  if (bucket === 'later') return addDays(d, 10)
  return null
}

const boardAction = (from, to) => {
  if (to === 'new') return from === 'in_progress' ? 'pause' : 'renew'
  if (to === 'in_progress') return from === 'new' || from === 'deferred' ? 'start' : from === 'review' ? 'return' : null
  if (to === 'review' || to === 'done') return from === 'review' ? (to === 'done' ? 'approve' : null) : from === 'new' || from === 'in_progress' ? 'complete' : null
  return null
}

const persist = (key, fallback) => {
  try {
    return localStorage.getItem(key) || fallback
  } catch {
    return fallback
  }
}
const remember = (key, value) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* приватный режим */
  }
}

const Flags = ({ t }) => (
  <span className="flex items-center gap-2 text-[12px] text-muted shrink-0">
    {t.checklist_total > 0 && (
      <span className={`inline-flex items-center gap-0.5 ${t.checklist_done === t.checklist_total ? 'text-ok' : ''}`} title={tr("Чек-лист")}>
        <Icon name="checks" className="w-3.5 h-3.5" /> {t.checklist_done}/{t.checklist_total}
      </span>
    )}
    {t.comments_count > 0 && (
      <span className="inline-flex items-center gap-0.5" title={tr("Комментарии")}>
        <Icon name="chat" className="w-3.5 h-3.5" /> {t.comments_count}
      </span>
    )}
    {t.timer_running && (
      <span className="inline-flex items-center gap-0.5 text-accent-ink" title={tr("Идёт учёт времени")}>
        <Icon name="clock" className="w-3.5 h-3.5" />
      </span>
    )}
  </span>
)

const TaskTile = ({ t, onOpen }) => (
  <button
    type="button"
    onClick={() => onOpen(t.id)}
    className={`w-full text-left bg-panel rounded-xl border p-3 hover:shadow-[var(--shadow)] transition cursor-pointer ${t.is_new ? 'border-accent' : 'border-line'}`}
  >
    <div className="flex items-start gap-1.5">
      {t.high_priority && <span title={tr("Важная")}>🔥</span>}
      <p className="font-semibold text-[14px] leading-snug break-words flex-1">{t.title}</p>
      {t.is_new && <span className="w-2 h-2 rounded-full bg-accent mt-1.5 shrink-0" title={tr("Новая")} />}
    </div>
    <div className="flex items-center gap-2 mt-2.5">
      <span className={`text-[12px] font-semibold flex-1 truncate ${t.overdue ? 'text-danger' : 'text-muted'}`}>
        {t.overdue ? '⏰ ' : ''}
        {dueLabel(t.deadline)}
      </span>
      <Flags t={t} />
      <AvatarStack users={[t.responsible, ...t.accomplices].filter(Boolean)} size={22} max={3} />
    </div>
  </button>
)

const Row = ({ t, onOpen }) => {
  const st = TASK_STATUS[t.status]
  return (
    <button type="button" onClick={() => onOpen(t.id)} className="w-full flex items-center gap-3 px-4 sm:px-6 py-3 hover:bg-hover text-left cursor-pointer border-b border-line">
      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: st.dot }} title={st.label} />
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-1.5">
          {t.high_priority && <span>🔥</span>}
          <span className={`font-semibold truncate ${t.status === 'done' ? 'line-through text-muted' : ''}`}>{t.title}</span>
          {t.is_new && <span className="text-[10.5px] font-bold text-accent-fg bg-accent rounded-full px-1.5 py-px shrink-0">{tr("новая")}</span>}
        </span>
        <span className="flex items-center gap-2 text-[12.5px] mt-0.5">
          <span className="text-muted shrink-0">{st.short}</span>
          <span className={`truncate ${t.overdue ? 'text-danger font-semibold' : 'text-muted'}`}>· {dueLabel(t.deadline)}</span>
          <span className="sm:hidden truncate text-faint">· {t.responsible?.display_name}</span>
        </span>
      </span>
      <Flags t={t} />
      <span className="hidden sm:flex items-center gap-2 w-44 shrink-0 min-w-0">
        <Avatar src={t.responsible?.avatar} name={t.responsible?.display_name} id={t.responsible?.id} size={26} />
        <span className="text-[13px] truncate">{t.responsible?.display_name}</span>
      </span>
    </button>
  )
}

const Tasks = () => {
  const { taskId } = useParams()
  const [params, setParams] = useSearchParams()
  const project = params.get('project')
  const projectTitle = params.get('title')
  const navigate = useNavigate()
  const { toast } = useApp()
  const counters = useWorkCounters().tasks
  const [scope, setScope] = useState(() => persist('bastion.tasks.scope', 'mine'))
  const [view, setView] = useState(() => persist('bastion.tasks.view', 'list'))
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('active')
  const [tasks, setTasks] = useState(null)
  const [creating, setCreating] = useState(()=>params.get('new')==='1')

  const load = useCallback(() => {
    return api
      .get('/api/tasks', project ? { scope: 'project', project_chat_id: project, q: q.trim() || undefined } : { scope, q: q.trim() || undefined })
      .then(setTasks)
      .catch((e) => toast(e.message, 'error'))
  }, [scope, q, toast, project])

  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, q])

  useEffect(() => {
    refreshCounters()
  }, [])

  // Обновляемся, когда что-то поменялось в другом месте (например, из чата).
  useEffect(() => {
    const on = () => load()
    window.addEventListener('bastion:work', on)
    return () => window.removeEventListener('bastion:work', on)
  }, [load])

  const changeScope = (s) => {
    setScope(s)
    remember('bastion.tasks.scope', s)
    setTasks(null)
  }
  const changeView = (v) => {
    setView(v)
    remember('bastion.tasks.view', v)
  }

  const visible = useMemo(() => {
    const list = tasks || []
    if (filter === 'active') return list.filter((t) => t.status !== 'done' && t.status !== 'deferred')
    if (filter === 'overdue') return list.filter((t) => t.overdue)
    if (filter === 'important') return list.filter((t) => t.high_priority && t.status !== 'done')
    if (filter === 'review') return list.filter((t) => t.status === 'review')
    return list
  }, [tasks, filter])

  const onChanged = (t, removedId) => {
    if (t?.status === 'done' && tasks?.some(item => item.id === t.id && item.status !== 'done')) {
      toast(tr("Выполнено") + ' · ' + t.title, 'success')
    }
    setTasks((list) => {
      if (!list) return list
      if (!t) return list.filter((x) => x.id !== removedId)
      return list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? t : x)) : [t, ...list]
    })
  }

  const move = async (task, from, to) => {
    try {
      let next
      if (view === 'plan') {
        if (!task.can.edit) return toast(tr("Срок меняет постановщик"), 'error')
        if (to === 'overdue') return toast(tr("Нельзя перенести в просроченные"), 'error')
        const d = planDeadline(to)
        next = await api.patch(`/api/tasks/${task.id}`, d ? { deadline: d.toISOString() } : { clear_deadline: true })
      } else {
        const action = boardAction(task.status, to)
        if (!action || !task.can[action === 'return' ? 'approve' : action]) return toast(tr("Так перенести задачу нельзя"), 'error')
        let comment
        if (action === 'return') {
          comment = window.prompt(tr("Что нужно доработать?"))
          if (comment === null) return
        }
        next = await api.post(`/api/tasks/${task.id}/status`, { action, comment })
      }
      onChanged(next)
      workChanged()
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const keep = project ? `?${params.toString()}` : ''
  const openTask = (id) => navigate(`/tasks/${id}${keep}`)

  const columns =
    view === 'board'
      ? BOARD.map((s) => ({
          id: s,
          title: TASK_STATUS[s].label,
          color: TASK_STATUS[s].dot,
          items: (tasks || []).filter((t) => (s === 'new' ? t.status === 'new' || t.status === 'deferred' : t.status === s)).filter((t) => filter !== 'overdue' || t.overdue).filter((t) => filter !== 'important' || t.high_priority),
        }))
      : PLAN.map((p) => ({ ...p, items: visible.filter((t) => planBucket(t) === p.id) }))

  const subtitle = [
    counters.active ? tr('{count} в работе', { count: counters.active }) : tr('Нет активных задач'),
    counters.overdue ? tr('{count} просрочено', { count: counters.overdue }) : null,
    counters.review ? tr('{count} ждут проверки', { count: counters.review }) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-bg">
      <PageHeader
        nav={<WorkTabs />}
        title={tr("Задачи")}
        subtitle={subtitle}
        icon="tasks"
        actions={
          <Button onClick={() => setCreating(true)} className="!h-9">
            <Icon name="plus" className="w-4 h-4" /> <span className="hidden sm:inline">{tr("Задача")}</span>
          </Button>
        }
      >
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          {project ? (
            <span className="inline-flex items-center gap-2 h-8.5 pl-3 pr-1.5 rounded-full bg-accent-soft text-accent-ink text-[13px] font-semibold max-w-full">
              <Icon name="users" className="w-4 h-4 shrink-0" />
              <span className="truncate">{tr("Проект «")}{projectTitle || tr("группа")}»</span>
              <button type="button" onClick={() => setParams({})} className="w-6 h-6 rounded-full grid place-items-center hover:bg-accent/15 cursor-pointer" aria-label={tr("Все мои задачи")}>
                <Icon name="x" className="w-3.5 h-3.5" />
              </button>
            </span>
          ) : (
            <Segmented items={SCOPES} value={scope} onChange={changeScope} />
          )}
          <div className="lg:ml-auto flex items-center gap-2">
            <div className="relative flex-1 lg:w-56">
              <Icon name="search" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
              <input className={`${inputClass} !h-8.5 pl-9 text-[14px]`} placeholder={tr("Поиск задач")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Поиск задач")} />
            </div>
            <div className="flex rounded-full bg-raised border border-line p-0.5 shrink-0" role="tablist" aria-label={tr("Вид")}>
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  role="tab"
                  aria-selected={view === v.id}
                  title={v.label}
                  onClick={() => changeView(v.id)}
                  className={`h-7.5 px-2.5 rounded-full text-[12.5px] font-semibold flex items-center gap-1 cursor-pointer ${view === v.id ? 'bg-panel shadow-sm text-fg' : 'text-muted'}`}
                >
                  <TabArt name={v.icon} />
                  <span className="hidden xl:inline">{v.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <Segmented
          className="mt-2.5"
          value={filter}
          onChange={setFilter}
          items={[
            { id: 'active', icon: 'tasks', label: tr('Активные') },
            { id: 'overdue', icon: 'timer', label: tr('Просрочены'), count: counters.overdue, alert: true },
            { id: 'review', icon: 'eye', label: tr('На контроле'), count: counters.review },
            { id: 'important', icon: 'star', label: tr('Важные') },
            { id: 'all', icon: 'list', label: tr('Все, включая завершённые') },
          ].filter((f) => view === 'list' || f.id === 'overdue' || f.id === 'important' || f.id === 'active')}
        />
      </PageHeader>

      {!tasks ? (
        <div className="flex-1 grid place-items-center">
          <Spinner />
        </div>
      ) : view === 'list' ? (
        <div className="flex-1 overflow-y-auto bg-panel">
          {visible.length === 0 ? (
            <Empty
              icon="tasks"
              title={q ? tr("Ничего не нашли") : filter === 'overdue' ? tr("Просроченных нет 🎉") : tr("Задач пока нет")}
              text={tr("Ставьте задачи себе и коллегам, а прямо из чата — через меню сообщения «Создать задачу».")}
              action={<Button onClick={() => setCreating(true)}>{tr("Создать задачу")}</Button>}
            />
          ) : (
            [...visible]
              .sort((a, b) => b.high_priority - a.high_priority || b.overdue - a.overdue || (a.deadline || '9').localeCompare(b.deadline || '9'))
              .map((t) => <Row key={t.id} t={t} onOpen={openTask} />)
          )}
        </div>
      ) : (
        <Kanban columns={columns} onMove={move} renderCard={(t) => <TaskTile t={t} onOpen={openTask} />} empty={view === 'plan' ? tr("Перетащите задачу сюда") : tr("Нет задач")} />
      )}

      {creating && (
        <TaskForm
          open
          onClose={() => {setCreating(false);if(params.has('new'))setParams(p=>{const next=new URLSearchParams(p);next.delete('new');return next},{replace:true})}}
          initial={project ? { project_chat_id: project, sourceLabel: `Задача проекта «${projectTitle || 'группа'}»` } : {}}
          onSaved={(t) => onChanged(t)}
        />
      )}
      {taskId && <TaskCard taskId={Number(taskId)} onClose={() => navigate(`/tasks${keep}`)} onChanged={onChanged} />}
    </div>
  )
}

export default Tasks
