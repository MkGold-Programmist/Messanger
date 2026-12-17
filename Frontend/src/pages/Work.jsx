import { tr } from '../lib/i18n.js'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { commitmentAction, dueShort } from '../lib/commitments'
import { dueLabel, hm, money, refreshCounters, stageOf, TASK_STATUS, workChanged } from '../lib/work'
import { plural } from '../lib/format'
import { Avatar, Spinner } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import { PageHeader } from '../components/work/ui'
import WorkTabs from '../components/work/WorkTabs'
import WorkDesk from '../components/work/WorkDesk'
import './workDesk.css'

// «Работа → Сегодня»: обещания, ожидания, горящие задачи, встречи и застрявшие сделки — на одном экране.

const greeting = () => {
  const h = new Date().getHours()
  return h < 5 ? tr('Доброй ночи') : h < 12 ? tr('Доброе утро') : h < 18 ? tr('Добрый день') : tr('Добрый вечер')
}

const Section = ({ icon, title, count, hint, children, empty }) => (
  <section className="today-card">
    <header className="flex items-center gap-2 px-4 pt-3.5 pb-2">
      <span className="today-ico"><Icon name={icon} className="w-[17px] h-[17px]" /></span>
      <h2 className="font-display font-bold text-[15.5px] flex-1 truncate">{title}</h2>
      {count > 0 && <span className="text-[12px] font-bold text-muted tabular-nums">{count}</span>}
    </header>
    {hint && <p className="px-4 -mt-1 pb-2 text-[12.5px] text-muted">{hint}</p>}
    {count > 0 ? <ul className="pb-1.5">{children}</ul> : <p className="px-4 pb-4 text-[13.5px] text-faint">{empty}</p>}
  </section>
)

const Stat = ({ n, label, tone, onClick }) => (
  <button type="button" onClick={onClick} className={`today-stat ${tone || ''}`} disabled={!onClick}>
    <span className="text-[26px] sm:text-[30px] font-display font-bold tabular-nums leading-none">{n}</span>
    <span className="text-[12px] sm:text-[12.5px] font-semibold opacity-80 mt-1">{label}</span>
  </button>
)

const PactRow = ({ c, onAct, onOpen }) => {
  const [busy, setBusy] = useState(false)
  const act = async (action, body) => {
    setBusy(true)
    try {
      await onAct(c, action, body)
    } finally {
      setBusy(false)
    }
  }
  const other = c.mine ? c.counterpart : c.owner
  return (
    <li className={`today-row ${busy ? 'opacity-60' : ''}`}>
      {other ? <Avatar src={other.avatar} name={other.display_name} id={other.id} size={34} /> : <span className="w-[34px] h-[34px] rounded-full grid place-items-center bg-accent-soft text-[17px] shrink-0">{c.kind === 'promise' ? '🤝' : '📌'}</span>}
      <button type="button" onClick={() => onOpen(c)} className="flex-1 min-w-0 text-left cursor-pointer">
        <span className="block font-semibold text-[14px] leading-snug line-clamp-2">{c.text}</span>
        <span className="flex items-center gap-1.5 text-[12.5px] mt-0.5 min-w-0">
          <span className={c.overdue ? 'text-danger font-semibold shrink-0' : 'text-muted shrink-0'}>
            {c.due_at ? `${c.overdue ? '⏰ ' : ''}${dueShort(c.due_at)}` : tr('без срока')}
          </span>
          <span className="text-faint truncate">· {c.mine ? (c.kind === 'promise' ? tr("обещал(а)") : tr("просит {value0}", { value0: c.counterpart?.display_name?.split(' ')[0] || 'коллега' })) : c.owner?.display_name} · {c.chat_title}</span>
        </span>
      </button>
      <div className="flex items-center gap-1 shrink-0">
        {c.mine ? (
          <>
            <button type="button" disabled={busy} onClick={() => act('due', { due_at: plusDay(c.due_at) })} className="today-btn" title={tr("Перенести на день")} aria-label={tr("Перенести на день")}>
              <Icon name="clock" className="w-4 h-4" />
            </button>
            <button type="button" disabled={busy} onClick={() => act('done', { reply: true })} className="today-btn today-btn-ok" title={tr("Готово — ответить в чат")} aria-label={tr("Готово")}>
              <Icon name="check" className="w-4 h-4" />
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={() => act('nudge')} className="today-btn" title={tr("Вежливо напомнить в чате")} aria-label={tr("Напомнить")}>
              <Icon name="bell" className="w-4 h-4" />
            </button>
            <button type="button" disabled={busy} onClick={() => act('done', { reply: true })} className="today-btn today-btn-ok" title={tr("Принято — ответить в чат")} aria-label={tr("Принято")}>
              <Icon name="check" className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </li>
  )
}

const plusDay = (iso) => {
  const d = iso && new Date(iso) > new Date() ? new Date(iso) : new Date()
  d.setDate(d.getDate() + 1)
  if (!iso) d.setHours(18, 0, 0, 0)
  return d.toISOString()
}

const TaskRow = ({ t, note, onOpen }) => (
  <li>
    <button type="button" onClick={() => onOpen(t.id)} className="today-row w-full text-left cursor-pointer">
      <span className="w-2.5 h-2.5 rounded-full shrink-0 ml-1 mr-1" style={{ background: TASK_STATUS[t.status]?.dot }} />
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-[14px] truncate">{t.high_priority ? '🔥 ' : ''}{t.title}</span>
        <span className={`block text-[12.5px] truncate ${t.overdue ? 'text-danger font-semibold' : 'text-muted'}`}>
          {note || `${t.overdue ? '⏰ ' : ''}${dueLabel(t.deadline)}`}
        </span>
      </span>
      <Icon name="chevron" className="w-4 h-4 text-faint shrink-0" />
    </button>
  </li>
)

const Work = () => {
  const { user, toast } = useApp()
  const navigate = useNavigate()
  const [data, setData] = useState(null)

  const load = useCallback(() => api.get('/api/work/today').then(setData).catch((e) => toast(e.message, 'error')), [toast])
  useEffect(() => {
    api.post('/api/work/routines/sync').catch(e=>toast(e.message,'error')).finally(load)
    const again = () => document.visibilityState === 'visible' && load()
    window.addEventListener('bastion:work', load)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('bastion:work', load)
      document.removeEventListener('visibilitychange', again)
    }
  }, [load, toast])

  const act = async (c, action, body) => {
    try {
      if (action === 'nudge') {
        await api.post(`/api/commitments/${c.id}/nudge`)
        toast(tr("Напомнили {value0} в чате", { value0: c.owner?.display_name?.split(' ')[0] || 'коллеге' }), 'success')
        return
      }
      await commitmentAction(c.id, action, body)
      if (action === 'done') toast(c.mine ? tr("Готово! Собеседник увидит ответ в чате") : tr("Отмечено как выполненное"), 'success')
      if (action === 'due') toast(tr("Перенесли на день — напомню заранее"), 'success')
      await load()
      refreshCounters()
      workChanged()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const openChat = (c) => navigate(`/c/${c.chat_id}?m=${c.message_id}`)
  const openTask = (id) => navigate(`/tasks/${id}`)

  const s = data?.summary
  const tasks = data ? [...new Map([...data.tasks.hot, ...data.tasks.new].map(t=>[t.id,t])).values()] : []
  const subtitle = !s
    ? tr('Собираю дела на сегодня…')
    : s.overdue
      ? tr('Просроченные дела: {count}. Начните с них.', { count: s.overdue })
      : s.promised + s.tasks + s.meetings
        ? tr('Всё по плану. Вот что важно сегодня')
        : tr('На сегодня всё чисто — отличный день, чтобы взяться за большое')

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-bg">
      <PageHeader icon="sunrise" nav={<WorkTabs />} title={`${greeting()}, ${user?.display_name?.split(' ')[0] || ''}`} subtitle={subtitle} />
      <div className="flex-1 overflow-y-auto">
        {!data ? (
          <div className="grid place-items-center py-20"><Spinner /></div>
        ) : (
          <div className="max-w-[1180px] mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-4">
            <WorkDesk key={user.id} data={data} userId={user.id}/>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 [&>*]:min-w-0">
              <Stat n={s.overdue} label={tr("просрочено")} tone={s.overdue ? 'today-stat-late' : ''} />
              <Stat n={s.promised} label={plural(s.promised, 'моё обещание', 'моих обещания', 'моих обещаний')} />
              <Stat n={s.waiting} label={tr("жду от коллег")} />
              <Stat n={s.meetings} label={plural(s.meetings, 'встреча', 'встречи', 'встреч')} onClick={() => navigate('/calendar')} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start [&>*]:min-w-0">
              <div className="space-y-4">
                <Section icon="flag" title={tr("Я обещал(а)")} count={data.commitments.mine.length} hint={tr("Из переписки: «пришлю завтра», «@вы, подготовьте…» — замечено автоматически")} empty={tr("Открытых обещаний нет. Напишите в чате «пришлю отчёт завтра» — и оно появится здесь с напоминанием.")}>
                  {data.commitments.mine.map((c) => <PactRow key={c.id} c={c} onAct={act} onOpen={openChat} />)}
                </Section>
                <Section icon="clock" title={tr("Жду от коллег")} count={data.commitments.waiting.length} empty={tr("Никто ничего вам не должен 🙂")}>
                  {data.commitments.waiting.map((c) => <PactRow key={c.id} c={c} onAct={act} onOpen={openChat} />)}
                </Section>
              </div>
              <div className="space-y-4">
                <Section icon="tasks" title={tr("Задачи на сегодня")} count={tasks.length + data.tasks.review.length} empty={tr("Горящих задач нет.")}>
                  {tasks.map((t) => <TaskRow key={t.id} t={t} note={t.is_new && !t.deadline ? 'новая задача' : null} onOpen={openTask} />)}
                  {data.tasks.review.map((t) => <TaskRow key={`r${t.id}`} t={t} note={`ждёт вашей проверки · ${t.responsible?.display_name || ''}`} onOpen={openTask} />)}
                </Section>
                <Section icon="calendar" title={tr("Встречи")} count={data.events.length} empty={tr("Сегодня без встреч — время для фокуса.")}>
                  {data.events.map((e) => (
                    <li key={e.id}>
                      <button type="button" onClick={() => navigate('/calendar', { state: { openEvent: e.id } })} className="today-row w-full text-left cursor-pointer">
                        <span className="w-[52px] shrink-0 text-[13px] font-bold tabular-nums">{e.all_day ? tr("весь день") : hm(e.starts_at)}</span>
                        <span className="flex-1 min-w-0">
                          <span className="block font-semibold text-[14px] truncate">{e.title}</span>
                          <span className="block text-[12.5px] text-muted truncate">{e.location || (e.all_day ? tr("весь день") : tr("до {value0}", { value0: hm(e.ends_at) }))}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </Section>
                <Section icon="funnel" title={tr("Сделки требуют внимания")} count={data.deals.length} empty={tr("Все сделки движутся.")}>
                  {data.deals.map((d) => (
                    <li key={d.id}>
                      <button type="button" onClick={() => navigate(`/crm/${d.id}`)} className="today-row w-full text-left cursor-pointer">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0 ml-1 mr-1" style={{ background: stageOf(d.stage).color }} />
                        <span className="flex-1 min-w-0">
                          <span className="block font-semibold text-[14px] truncate">{d.title}</span>
                          <span className={`block text-[12.5px] truncate ${d.overdue ? 'text-danger font-semibold' : 'text-muted'}`}>
                            {d.overdue ? tr("⏰ закрыть до {value0}", { value0: dueLabel(d.close_date) }) : tr("{value0} {value1} без движения", { value0: d.days_in_stage, value1: plural(d.days_in_stage, 'день', 'дня', 'дней') })} · {d.stage_label}
                          </span>
                        </span>
                        <span className="text-[13px] font-bold tabular-nums shrink-0">{money(d.amount, d.currency, true)}</span>
                      </button>
                    </li>
                  ))}
                </Section>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default Work
