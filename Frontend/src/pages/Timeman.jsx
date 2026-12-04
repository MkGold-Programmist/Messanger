import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { ABSENCE_KINDS, dayMonth, duration, hm, monthTitle, parseYmd, weekdayShort, ymd } from '../lib/work'
import { Avatar, Button, Empty, Field, IconButton, inputClass, Modal, Spinner } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import { PageHeader, Segmented, Stat } from '../components/work/ui'
import { FinishDayModal } from '../components/work/WorkDay'
import { dayState, useWorkDay } from '../lib/workday'

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const shiftMonth = (key, n) => {
  const [y, m] = key.split('-').map(Number)
  return monthKey(new Date(y, m - 1 + n, 1))
}
const daysOf = (key) => {
  const [y, m] = key.split('-').map(Number)
  const count = new Date(y, m, 0).getDate()
  return Array.from({ length: count }, (_, i) => new Date(y, m - 1, i + 1))
}
const MonthNav = ({ month, onChange }) => (
  <div className="flex items-center gap-1">
    <IconButton icon="back" label="Предыдущий месяц" onClick={() => onChange(shiftMonth(month, -1))} className="!w-8.5 !h-8.5" />
    <span className="font-semibold text-[14px] w-36 text-center">{monthTitle(parseYmd(`${month}-01`))}</span>
    <IconButton icon="chevron" label="Следующий месяц" onClick={() => onChange(shiftMonth(month, 1))} className="!w-8.5 !h-8.5" />
  </div>
)

// ---------- мой день и табель ----------

const MyDay = () => {
  const { user, isAdmin, toast } = useApp()
  const { day, live, act } = useWorkDay()
  const [finish, setFinish] = useState(false)
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const [who, setWho] = useState(null)
  const [people, setPeople] = useState([])
  const [report, setReport] = useState(null)

  useEffect(() => {
    if (isAdmin) api.get('/api/users', { limit: 200 }).then(setPeople).catch(() => {})
  }, [isAdmin])

  useEffect(() => {
    setReport(null)
    api
      .get('/api/timeman/report', { month, user_id: who || undefined })
      .then(setReport)
      .catch((e) => toast(e.message, 'error'))
  }, [month, who, toast, day?.status])

  const st = dayState(day?.status)
  const avg = report && report.days_worked ? report.total_seconds / report.days_worked : 0

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        {day && (
          <section className="rounded-3xl bg-panel border border-line p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-5">
            <div className="flex-1">
              <p className="text-[12.5px] font-bold uppercase tracking-wide" style={{ color: st.color }}>
                ● {st.label}
              </p>
              <p className="font-display font-bold text-[44px] leading-none tabular-nums mt-2">{duration(live, true)}</p>
              <p className="text-[13.5px] text-muted mt-2">
                {day.started_at ? `Начало в ${hm(day.started_at)}` : `Доброе утро, ${user.display_name.split(' ')[0]}! Начните день, чтобы коллеги видели, что вы на месте.`}
                {day.paused_seconds ? ` · перерывы ${duration(day.paused_seconds)}` : ''}
                {day.ended_at ? ` · конец в ${hm(day.ended_at)}` : ''}
              </p>
              {day.report && <p className="mt-2 text-[14px] bg-raised rounded-xl px-3 py-2 whitespace-pre-wrap">{day.report}</p>}
            </div>
            <div className="flex sm:flex-col gap-2 sm:w-52">
              {(day.status === 'off' || day.status === 'done') && (
                <Button onClick={() => act('start')} className="flex-1 sm:flex-none !h-12 !bg-ok !text-white">
                  <Icon name="play" className="w-4 h-4" /> {day.status === 'done' ? 'Продолжить день' : 'Начать день'}
                </Button>
              )}
              {day.status === 'working' && (
                <>
                  <Button variant="soft" onClick={() => act('pause')} className="flex-1 sm:flex-none !h-12"><Icon name="pause" className="w-4 h-4" /> Перерыв</Button>
                  <Button onClick={() => setFinish(true)} className="flex-1 sm:flex-none !h-12"><Icon name="stop" className="w-3.5 h-3.5" /> Завершить</Button>
                </>
              )}
              {day.status === 'paused' && (
                <>
                  <Button onClick={() => act('resume')} className="flex-1 sm:flex-none !h-12 !bg-ok !text-white"><Icon name="play" className="w-4 h-4" /> Продолжить</Button>
                  <Button variant="soft" onClick={() => setFinish(true)} className="flex-1 sm:flex-none !h-12">Завершить</Button>
                </>
              )}
            </div>
          </section>
        )}

        <section>
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <h2 className="font-bold text-[17px] flex-1">Табель</h2>
            {isAdmin && (
              <select className={`${inputClass} !h-8.5 !w-auto text-[13.5px]`} value={who || ''} onChange={(e) => setWho(e.target.value || null)} aria-label="Сотрудник">
                <option value="">Мой табель</option>
                {people.filter((p) => p.id !== user.id).map((p) => (
                  <option key={p.id} value={p.id}>{p.display_name}</option>
                ))}
              </select>
            )}
            <MonthNav month={month} onChange={setMonth} />
          </div>
          {!report ? (
            <div className="py-10 grid place-items-center"><Spinner /></div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-3">
                <Stat label="Отработано" value={duration(report.total_seconds)} />
                <Stat label="Рабочих дней" value={report.days_worked} />
                <Stat label="В среднем за день" value={avg ? duration(avg) : '—'} tone={report.days_worked >= 3 && avg < 6 * 3600 ? 'bad' : undefined} />
              </div>
              {report.days.length === 0 ? (
                <p className="text-sm text-muted text-center py-6">За этот месяц записей нет</p>
              ) : (
                <ul className="bg-panel rounded-2xl border border-line divide-y divide-line">
                  {report.days.map((d) => (
                    <li key={d.id} className="px-4 py-2.5">
                      <div className="flex items-center gap-3 text-[14px]">
                        <span className="w-24 shrink-0 font-semibold">
                          {weekdayShort(parseYmd(d.day))}, {dayMonth(parseYmd(d.day))}
                        </span>
                        <span className="text-muted flex-1 tabular-nums">
                          {hm(d.started_at)} – {d.ended_at ? hm(d.ended_at) : '…'}
                          {d.paused_seconds ? ` · перерыв ${duration(d.paused_seconds)}` : ''}
                        </span>
                        <span className="font-bold tabular-nums">{duration(d.worked_seconds)}</span>
                      </div>
                      <div className="h-1 rounded-full bg-raised mt-1.5 overflow-hidden">
                        <div className="h-full rounded-full" style={{ width: `${Math.min(100, (d.worked_seconds / (9 * 3600)) * 100)}%`, background: d.worked_seconds >= 8 * 3600 ? 'var(--ok)' : '#e0901b' }} />
                      </div>
                      {d.report && <p className="text-[13px] text-muted mt-1.5 whitespace-pre-wrap">{d.report}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      </div>
      <FinishDayModal open={finish} onClose={() => setFinish(false)} worked={live} onFinish={(r) => act('finish', { report: r })} />
    </div>
  )
}

// ---------- кто на работе ----------

const Team = () => {
  const { toast } = useApp()
  const [data, setData] = useState(null)
  useEffect(() => {
    const load = () => api.get('/api/timeman/team').then(setData).catch((e) => toast(e.message, 'error'))
    load()
    const id = setInterval(load, 60_000)
    return () => clearInterval(id)
  }, [toast])
  if (!data) return <div className="flex-1 grid place-items-center"><Spinner /></div>
  const order = { working: 0, paused: 1, done: 2, off: 3 }
  const list = [...data.members].sort((a, b) => !!a.absence - !!b.absence || order[a.status] - order[b.status])
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5">
        <div className="grid grid-cols-3 gap-3 mb-4">
          <Stat label="Работают" value={data.working} tone="ok" />
          <Stat label="Всего сотрудников" value={data.members.length} />
          <Stat label="Отсутствуют" value={data.absent} />
        </div>
        <ul className="bg-panel rounded-2xl border border-line divide-y divide-line">
          {list.map((m) => {
            const st = dayState(m.status)
            const ab = m.absence && ABSENCE_KINDS[m.absence.kind]
            return (
              <li key={m.user.id} className="flex items-center gap-3 px-4 py-3">
                <Avatar src={m.user.avatar} name={m.user.display_name} id={m.user.id} size={40} online={m.user.online} />
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold truncate">{m.user.display_name}</span>
                  <span className="block text-[12.5px] text-muted truncate">{[m.user.position, m.user.department].filter(Boolean).join(', ') || '—'}</span>
                </span>
                {ab ? (
                  <span className="text-[12.5px] font-semibold rounded-full px-2.5 py-1 shrink-0" style={{ background: `${ab.color}1f`, color: ab.color }}>
                    {ab.emoji} {ab.label} до {dayMonth(parseYmd(m.absence.until))}
                  </span>
                ) : (
                  <span className="text-right shrink-0">
                    <span className="block text-[12.5px] font-bold" style={{ color: st.color }}>● {st.label}</span>
                    {m.started_at && <span className="block text-[12px] text-muted tabular-nums">с {hm(m.started_at)} · {duration(m.worked_seconds)}</span>}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

// ---------- график отсутствий ----------

const AbsenceForm = ({ onClose, onSaved }) => {
  const { user, isAdmin, toast } = useApp()
  const [kind, setKind] = useState('vacation')
  const [start, setStart] = useState(() => ymd(new Date()))
  const [end, setEnd] = useState(() => ymd(new Date()))
  const [comment, setComment] = useState('')
  const [who, setWho] = useState(user.id)
  const [people, setPeople] = useState([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (isAdmin) api.get('/api/users', { limit: 200 }).then(setPeople).catch(() => {})
  }, [isAdmin])
  const save = async () => {
    setBusy(true)
    try {
      await api.post('/api/absences', { user_id: who, kind, start_date: start, end_date: end < start ? start : end, comment: comment.trim() || null })
      onSaved()
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} title="Отметить отсутствие" footer={<><Button variant="ghost" onClick={onClose}>Отмена</Button><Button onClick={save} loading={busy}>Сохранить</Button></>}>
      <div className="space-y-4">
        {isAdmin && people.length > 0 && (
          <Field label="Сотрудник">
            <select className={inputClass} value={who} onChange={(e) => setWho(e.target.value)}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>{p.id === user.id ? `${p.display_name} (вы)` : p.display_name}</option>
              ))}
            </select>
          </Field>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {Object.entries(ABSENCE_KINDS).map(([id, k]) => (
            <button
              key={id}
              type="button"
              onClick={() => setKind(id)}
              className="h-11 rounded-xl border text-[14px] font-semibold cursor-pointer transition"
              style={kind === id ? { background: `${k.color}1f`, borderColor: k.color, color: k.color } : { borderColor: 'var(--line)' }}
            >
              {k.emoji} {k.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="С"><input type="date" className={inputClass} value={start} onChange={(e) => e.target.value && setStart(e.target.value)} /></Field>
          <Field label="По"><input type="date" className={inputClass} value={end} min={start} onChange={(e) => e.target.value && setEnd(e.target.value)} /></Field>
        </div>
        <Field label="Комментарий"><input className={inputClass} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} placeholder="Например, кто замещает" /></Field>
      </div>
    </Modal>
  )
}

const Absences = () => {
  const { toast } = useApp()
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const [rows, setRows] = useState(null)
  const [adding, setAdding] = useState(false)
  const [today] = useState(() => ymd(new Date()))

  const load = useCallback(() => {
    api.get('/api/absences', { month }).then(setRows).catch((e) => toast(e.message, 'error'))
  }, [month, toast])
  useEffect(load, [load])

  const days = useMemo(() => daysOf(month), [month])
  const people = useMemo(() => {
    const map = new Map()
    for (const r of rows || []) {
      if (!map.has(r.user.id)) map.set(r.user.id, { user: r.user, items: [] })
      map.get(r.user.id).items.push(r)
    }
    return [...map.values()].sort((a, b) => a.user.display_name.localeCompare(b.user.display_name, 'ru'))
  }, [rows])

  const remove = async (r) => {
    if (!window.confirm(`Удалить «${r.label}» ${r.user.display_name}?`)) return
    try {
      await api.del(`/api/absences/${r.id}`)
      load()
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const first = ymd(days[0])
  const last = ymd(days[days.length - 1])
  const colOf = (s) => (s < first ? 1 : parseYmd(s).getDate())

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="px-4 sm:px-6 py-5">
        <div className="flex items-center gap-3 flex-wrap mb-3">
          <MonthNav month={month} onChange={setMonth} />
          <div className="flex gap-2 flex-wrap text-[12px]">
            {Object.values(ABSENCE_KINDS).map((k) => (
              <span key={k.label} className="inline-flex items-center gap-1 text-muted">
                <span className="w-2.5 h-2.5 rounded" style={{ background: k.color }} /> {k.label}
              </span>
            ))}
          </div>
          <Button variant="soft" className="ml-auto !h-9" onClick={() => setAdding(true)}>
            <Icon name="plus" className="w-4 h-4" /> Отсутствие
          </Button>
        </div>
        {!rows ? (
          <div className="py-10 grid place-items-center"><Spinner /></div>
        ) : people.length === 0 ? (
          <Empty icon="sunrise" title="В этом месяце все на месте" text="Отмечайте отпуска, больничные и командировки — коллеги будут знать, к кому обратиться." />
        ) : (
          <div className="bg-panel rounded-2xl border border-line overflow-x-auto">
            <div className="min-w-[760px]">
              <div className="grid border-b border-line" style={{ gridTemplateColumns: `180px repeat(${days.length}, minmax(0, 1fr))` }}>
                <div />
                {days.map((d) => {
                  const we = d.getDay() === 0 || d.getDay() === 6
                  const isToday = ymd(d) === today
                  return (
                    <div key={d.getDate()} className={`text-center py-1.5 text-[11px] font-semibold ${isToday ? 'text-accent-fg bg-accent' : we ? 'text-faint bg-raised' : 'text-muted'}`}>
                      {d.getDate()}
                    </div>
                  )
                })}
              </div>
              {people.map((p) => (
                <div key={p.user.id} className="grid items-center border-b border-line last:border-0" style={{ gridTemplateColumns: `180px repeat(${days.length}, minmax(0, 1fr))` }}>
                  <div className="flex items-center gap-2 px-3 py-2 min-w-0" style={{ gridRow: 1, gridColumn: 1 }}>
                    <Avatar src={p.user.avatar} name={p.user.display_name} id={p.user.id} size={28} />
                    <span className="truncate text-[13.5px] font-medium">{p.user.display_name}</span>
                  </div>
                  {p.items.map((r) => {
                    const k = ABSENCE_KINDS[r.kind]
                    const from = colOf(r.start_date)
                    const to = r.end_date > last ? days.length : parseYmd(r.end_date).getDate()
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => r.can_delete && remove(r)}
                        title={`${r.label}: ${dayMonth(parseYmd(r.start_date))} — ${dayMonth(parseYmd(r.end_date))}${r.comment ? ` · ${r.comment}` : ''}${r.can_delete ? ' (нажмите, чтобы удалить)' : ''}`}
                        className="h-6 mx-px rounded-md text-[11px] font-bold text-white truncate px-1.5 text-left cursor-pointer"
                        style={{ gridRow: 1, gridColumn: `${from + 1} / ${to + 2}`, background: k.color }}
                      >
                        {k.emoji} {r.label}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {adding && <AbsenceForm onClose={() => setAdding(false)} onSaved={load} />}
    </div>
  )
}

const Timeman = () => {
  const [tab, setTab] = useState('me')
  return (
    <div className="flex-1 min-w-0 flex flex-col bg-bg">
      <PageHeader title="Рабочее время" subtitle="Учёт дня, команда и график отсутствий" icon="clock">
        <Segmented
          value={tab}
          onChange={setTab}
          items={[
            { id: 'me', label: 'Мой день', icon: 'clock' },
            { id: 'team', label: 'Кто на работе', icon: 'users' },
            { id: 'absences', label: 'Отсутствия', icon: 'sunrise' },
          ]}
        />
      </PageHeader>
      {tab === 'me' && <MyDay />}
      {tab === 'team' && <Team />}
      {tab === 'absences' && <Absences />}
    </div>
  )
}

export default Timeman
