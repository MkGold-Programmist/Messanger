import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { dueLabel, money, OPEN_STAGES, stageOf, TASK_STATUS, timeAgo } from '../../lib/work'
import { Avatar, Button, IconButton, inputClass, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import DealForm from './DealForm'
import TaskForm from './TaskForm'
import { Drawer, DrawerHead, PersonChip, Pill } from './ui'

const ACT = {
  note: { icon: 'edit', get label() { return tr('Заметка') } },
  call: { icon: 'phone', get label() { return tr('Звонок') } },
  meeting: { icon: 'users', get label() { return tr('Встреча') } },
  email: { icon: 'mail', get label() { return tr('Письмо') } },
  stage: { icon: 'funnel', get label() { return tr('Стадия') } },
  task: { icon: 'tasks', get label() { return tr('Задача') } },
  system: { icon: 'info', get label() { return tr('Событие') } },
  event: { icon: 'calendar', get label() { return tr('Встреча') } },
}

// Полоса стадий как в Битрикс24: клик — переход на стадию.
const StageBar = ({ stage, onPick, disabled }) => {
  const idx = OPEN_STAGES.findIndex((s) => s.id === stage)
  const closed = stage === 'won' || stage === 'lost'
  const color = stageOf(stage).color
  return (
    <div className="flex gap-1" role="group" aria-label={tr("Стадия сделки")}>
      {OPEN_STAGES.map((s, i) => {
        const passed = closed ? stage === 'won' : i <= idx
        return (
          <button
            key={s.id}
            type="button"
            disabled={disabled}
            title={s.label}
            onClick={() => onPick(s.id)}
            className="flex-1 h-8 rounded-md text-[11px] font-bold truncate px-1 transition cursor-pointer disabled:cursor-default"
            style={passed ? { background: closed ? color : s.color, color: '#fff' } : { background: 'var(--raised)', color: 'var(--muted)' }}
          >
            {s.label}
          </button>
        )
      })}
    </div>
  )
}

const DealCard = ({ dealId, onClose, onChanged }) => {
  const { toast } = useApp()
  const navigate = useNavigate()
  const [deal, setDeal] = useState(null)
  const [tasks, setTasks] = useState([])
  const [error, setError] = useState(null)
  const [kind, setKind] = useState('note')
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [taskOpen, setTaskOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const loadTasks = () => api.get('/api/tasks', { scope: 'all', deal_id: dealId }).then(setTasks).catch(() => {})

  useEffect(() => {
    let alive = true
    setDeal(null)
    api
      .get(`/api/crm/deals/${dealId}`)
      .then((d) => alive && setDeal(d))
      .catch((e) => alive && setError(e.message))
    api
      .get('/api/tasks', { scope: 'all', deal_id: dealId })
      .then((t) => alive && setTasks(t))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [dealId])

  const apply = (d) => {
    setDeal(d)
    onChanged?.(d)
  }

  const patch = async (body) => {
    try {
      apply(await api.patch(`/api/crm/deals/${dealId}`, body))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const close = (won) => {
    if (won) return patch({ stage: 'won' })
    const reason = window.prompt(tr("Почему сделка провалена? (цена, конкурент, нет бюджета…)"))
    if (reason && reason.trim()) patch({ stage: 'lost', lost_reason: reason.trim() })
  }

  const addActivity = async (e) => {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    try {
      apply(await api.post(`/api/crm/deals/${dealId}/activities`, { kind, text: text.trim() }))
      setText('')
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!window.confirm(tr("Удалить сделку вместе с историей?"))) return
    try {
      await api.del(`/api/crm/deals/${dealId}`)
      onChanged?.(null, dealId)
      onClose()
      toast(tr("Сделка удалена"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const st = deal && stageOf(deal.stage)
  const closed = deal && (deal.stage === 'won' || deal.stage === 'lost')

  return (
    <Drawer open onClose={onClose} label={tr("Карточка сделки")} width="md:w-[640px]">
      <DrawerHead
        onClose={onClose}
        actions={
          deal?.can_edit && (
            <>
              <IconButton icon="edit" label={tr("Редактировать")} onClick={() => setEditing(true)} />
              <IconButton icon="trash" label={tr("Удалить сделку")} onClick={remove} />
            </>
          )
        }
      >
        <p className="text-[13px] text-muted font-semibold">{tr("Сделка №")}{dealId}</p>
      </DrawerHead>

      {!deal ? (
        <div className="flex-1 grid place-items-center">{error ? <p className="text-danger text-sm">{error}</p> : <Spinner />}</div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          <div className="px-5 pt-4">
            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
              <Pill color={st.color} solid={closed}>{st.label}</Pill>
              {deal.overdue && <Pill color="#d71f2b">{tr("Срок закрытия прошёл")}</Pill>}
              {!closed && <span className="text-[12px] text-muted">{deal.days_in_stage ? tr("{value0} дн. на стадии", { value0: deal.days_in_stage }) : tr("сегодня на стадии")}</span>}
            </div>
            <h2 className="font-display font-bold text-[21px] leading-snug break-words">{deal.title}</h2>
            <p className="font-display font-bold text-[28px] mt-1 tabular-nums">{money(deal.amount, deal.currency)}</p>
            {deal.lost_reason && <p className="text-[13.5px] text-muted mt-1">{tr("Причина:")} {deal.lost_reason}</p>}

            <div className="mt-4">
              <StageBar stage={deal.stage} disabled={!deal.can_edit} onPick={(s) => s !== deal.stage && patch({ stage: s })} />
            </div>
            {deal.can_edit && (
              <div className="flex gap-2 mt-3">
                {closed ? (
                  <Button variant="soft" onClick={() => patch({ stage: 'work' })}>
                    <Icon name="refresh" className="w-4 h-4" /> {tr("Вернуть в работу")}
                  </Button>
                ) : (
                  <>
                    <Button onClick={() => close(true)} className="!bg-ok !text-white">
                      <Icon name="check" className="w-4 h-4" /> {tr("Сделка успешна")}
                    </Button>
                    <Button variant="soft" onClick={() => close(false)}>{tr("Провалена")}</Button>
                  </>
                )}
              </div>
            )}
          </div>

          <dl className="mx-5 my-4 rounded-2xl border border-line divide-y divide-line text-[14px]">
            <div className="flex items-center gap-3 px-3.5 py-2.5">
              <dt className="w-32 shrink-0 text-muted">{tr("Ответственный")}</dt>
              <dd className="min-w-0">{deal.responsible ? <PersonChip user={deal.responsible} /> : '—'}</dd>
            </div>
            <div className="flex items-center gap-3 px-3.5 py-2.5">
              <dt className="w-32 shrink-0 text-muted">{tr("Закрыть до")}</dt>
              <dd className={deal.overdue ? 'text-danger font-semibold' : ''}>{deal.close_date ? dueLabel(deal.close_date) : '—'}</dd>
            </div>
            {deal.contact && (
              <div className="flex items-start gap-3 px-3.5 py-2.5">
                <dt className="w-32 shrink-0 text-muted">{tr("Клиент")}</dt>
                <dd className="min-w-0 space-y-0.5">
                  <p className="font-semibold">{deal.contact.name}</p>
                  {deal.contact.company && (
                    <p className="text-muted flex items-center gap-1">
                      <Icon name="building" className="w-3.5 h-3.5" /> {deal.contact.company}
                      {deal.contact.position ? `, ${deal.contact.position}` : ''}
                    </p>
                  )}
                  {deal.contact.phone && (
                    <a href={`tel:${deal.contact.phone}`} className="text-accent-ink flex items-center gap-1 hover:underline">
                      <Icon name="phone" className="w-3.5 h-3.5" /> {deal.contact.phone}
                    </a>
                  )}
                  {deal.contact.email && (
                    <a href={`mailto:${deal.contact.email}`} className="text-accent-ink flex items-center gap-1 hover:underline">
                      <Icon name="mail" className="w-3.5 h-3.5" /> {deal.contact.email}
                    </a>
                  )}
                </dd>
              </div>
            )}
          </dl>

          {/* Задачи и встречи по сделке */}
          <section className="px-5 pb-2">
            <div className="flex items-center gap-2 mb-2">
              <h3 className="text-[13px] font-bold text-muted flex-1">{tr("Дела по сделке")}</h3>
              <button type="button" onClick={() => setTaskOpen(true)} className="text-[13px] font-semibold text-accent-ink cursor-pointer">{tr("+ Задача")}</button>
              <button type="button" onClick={() => navigate(`/calendar?deal=${dealId}&title=${encodeURIComponent(`Встреча: ${deal.title}`)}`)} className="text-[13px] font-semibold text-accent-ink cursor-pointer">
                {tr("+ Встреча")}
              </button>
            </div>
            {tasks.length === 0 ? (
              <p className="text-[13px] text-faint mb-2">{tr("Нет задач — запланируйте следующий шаг, чтобы сделка не «остыла».")}</p>
            ) : (
              <ul className="space-y-1 mb-2">
                {tasks.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => navigate(`/tasks/${t.id}`)} className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-hover text-left cursor-pointer">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: TASK_STATUS[t.status].dot }} />
                      <span className={`flex-1 truncate text-[14px] ${t.status === 'done' ? 'line-through text-muted' : 'font-medium'}`}>{t.title}</span>
                      <span className={`text-[12px] shrink-0 ${t.overdue ? 'text-danger' : 'text-muted'}`}>{dueLabel(t.deadline)}</span>
                      <Avatar src={t.responsible?.avatar} name={t.responsible?.display_name} id={t.responsible?.id} size={22} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Таймлайн */}
          <section className="px-5 py-3 pb-8">
            <h3 className="text-[13px] font-bold text-muted mb-2">{tr("История")}</h3>
            <form onSubmit={addActivity} className="rounded-2xl border border-line p-2 mb-4">
              <div className="flex gap-1 mb-2">
                {['note', 'call', 'meeting', 'email'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    className={`h-7.5 px-2.5 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1 cursor-pointer ${kind === k ? 'bg-accent-soft text-accent-ink' : 'text-muted hover:bg-hover'}`}
                  >
                    <Icon name={ACT[k].icon} className="w-3.5 h-3.5" /> {ACT[k].label}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  className={`${inputClass} !h-10`}
                  placeholder={kind === 'call' ? tr("Итоги звонка") : kind === 'meeting' ? tr("Итоги встречи") : kind === 'email' ? tr("О чём письмо") : tr("Заметка по сделке")}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={4000}
                  aria-label={tr("Запись в историю")}
                />
                <Button type="submit" disabled={!text.trim()} loading={busy}>
                  {tr("Добавить")}
                </Button>
              </div>
            </form>
            <ol className="relative border-l-2 border-line ml-3 space-y-4">
              {deal.activities.map((a) => {
                const meta = ACT[a.kind] || ACT.system
                return (
                  <li key={a.id} className="pl-5 relative">
                    <span className="absolute -left-[13px] top-0 w-6 h-6 rounded-full bg-panel border-2 border-line grid place-items-center text-muted">
                      <Icon name={meta.icon} className="w-3 h-3" />
                    </span>
                    <p className="text-[12px] text-muted">
                      <b className="text-fg/80">{meta.label}</b>
                      {a.author ? ` · ${a.author.display_name}` : ''} · {timeAgo(a.created_at)}
                    </p>
                    <p className="text-[14.5px] whitespace-pre-wrap break-words mt-0.5">{a.text}</p>
                  </li>
                )
              })}
            </ol>
          </section>
        </div>
      )}

      {editing && deal && <DealForm open deal={deal} onClose={() => setEditing(false)} onSaved={apply} />}
      {taskOpen && deal && (
        <TaskForm
          open
          onClose={() => setTaskOpen(false)}
          initial={{ deal_id: deal.id, sourceLabel: `Сделка: ${deal.title}`, responsible: deal.responsible }}
          onSaved={() => {
            loadTasks()
            api.get(`/api/crm/deals/${dealId}`).then(apply).catch(() => {})
          }}
        />
      )}
    </Drawer>
  )
}

export default DealCard
