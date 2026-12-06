import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { ABSENCE_KINDS, dayMonth, duration, hm, monthTitle, parseYmd, weekdayShort, ymd } from '../lib/work'
import { Avatar, Button, Empty, Field, IconButton, inputClass, Modal, Spinner } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import { PageHeader, Segmented, Stat } from '../components/work/ui'
import { DayButtons, FinishDayModal, PresenceBadge } from '../components/work/WorkDay'
import { DayDetail, Offices, Summary } from '../components/work/TimemanAdmin'
import { dayState, downloadCsv, METHOD, PRESENCE, REVIEW, useDayActions, useWorkDay } from '../lib/workday'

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

const TARGET = 8 * 3600

// Кольцо прогресса к 8 часам: SVG, перерисовывается только длина дуги.
const Ring = ({ value, color, children }) => {
  const r = 54
  const len = 2 * Math.PI * r
  const k = Math.min(1, value / TARGET)
  return (
    <div className="relative w-[96px] h-[96px] sm:w-[148px] sm:h-[148px] shrink-0">
      <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90" aria-hidden="true">
        <circle cx="64" cy="64" r={r} fill="none" stroke="var(--line)" strokeWidth="9" />
        <circle cx="64" cy="64" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={len} strokeDashoffset={len * (1 - k)} strokeOpacity={k > 0.004 ? 1 : 0} className="ring-arc" />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  )
}

const PresenceHint = ({ day }) => {
  const c = day.check
  if (!c?.active || (day.status !== 'off' && day.status !== 'done')) return null
  const [icon, text, tone] = c.network
    ? ['wifi', `Вы в сети офиса «${c.network.name}» — отметка подтвердится сама`, 'ok']
    : c.remote
      ? ['home', `Сегодня: ${c.remote.toLowerCase()} — проверка места не нужна`, 'ok']
      : c.geo
        ? ['location', 'При старте проверим геопозицию — разрешите доступ, когда браузер спросит', 'idle']
        : ['qr', 'Отсканируйте QR-код у входа в офис', 'idle']
  return (
    <p className={`mt-3 inline-flex items-start gap-2 text-[13px] rounded-xl px-3 py-2 ${tone === 'ok' ? 'bg-[#1f9d551c] text-ok' : 'bg-raised text-muted'}`}>
      <Icon name={icon} className="w-4 h-4 mt-px shrink-0" /> {text}
    </p>
  )
}

const MyDay = ({ month, nav }) => {
  const { user, isAdmin, toast } = useApp()
  const { day, live } = useWorkDay()
  const { finish } = useDayActions()
  const [finishing, setFinishing] = useState(false)
  const [who, setWho] = useState(null)
  const [people, setPeople] = useState([])
  const [report, setReport] = useState(null)
  const [detail, setDetail] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (isAdmin) api.get('/api/users', { limit: 200 }).then(setPeople).catch(() => {})
  }, [isAdmin])

  useEffect(() => {
    let alive = true
    api
      .get('/api/timeman/report', { month, user_id: who || undefined })
      .then((r) => alive && setReport(r))
      .catch((e) => toast(e.message, 'error'))
    return () => {
      alive = false
    }
  }, [month, who, toast, day?.status, day?.presence, reloadKey])

  const st = dayState(day?.status)
  const avg = report && report.days_worked ? report.total_seconds / report.days_worked : 0
  const exportCsv = () =>
    downloadCsv(`tabel-${report.month}-${(report.user?.username || 'me').replace(/\W+/g, '')}.csv`, [
      ['Дата', 'Начало', 'Конец', 'Перерывы, мин', 'Отработано, ч', 'Где', 'Подтверждение', 'Опоздание, мин', 'Проверка', 'Отчёт'],
      ...report.days.map((d) => [
        d.day,
        hm(d.started_at),
        d.ended_at ? hm(d.ended_at) : '',
        Math.round(d.paused_seconds / 60),
        (d.worked_seconds / 3600).toFixed(2).replace('.', ','),
        d.presence ? PRESENCE[d.presence].label + (d.office ? ` «${d.office}»` : '') : '',
        d.presence_method ? METHOD[d.presence_method] : '',
        d.late_minutes || '',
        d.review ? REVIEW[d.review].label : '',
        d.report || '',
      ]),
    ])

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        {day && (
          <section className="day-hero relative overflow-hidden rounded-3xl glass-strong border border-glass p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-5">
            <div className="flex items-start sm:items-center gap-4 sm:gap-5 flex-1 min-w-0">
              <Ring value={live} color={day.status === 'working' ? 'var(--ok)' : st.color}>
                <div>
                  <p className="font-display font-bold text-[20px] sm:text-[28px] leading-none tabular-nums">{Math.min(999, Math.floor((live / TARGET) * 100))}%</p>
                  <p className="text-[10.5px] sm:text-[11.5px] text-muted mt-1">из 8 ч</p>
                </div>
              </Ring>
              <div className="flex-1 min-w-0">
                <p className="text-[12.5px] font-bold inline-flex items-center gap-1.5" style={{ color: st.color }}>
                  <span className={`relative w-2 h-2 rounded-full ${day.status === 'working' ? 'live-dot' : ''}`} style={{ background: st.color }} /> {st.label}
                </p>
                <p className="font-display font-bold text-[34px] sm:text-[44px] leading-none tabular-nums mt-1.5">{duration(live, true)}</p>
                <p className="text-[13.5px] text-muted mt-2">
                  {day.started_at ? `Начало в ${hm(day.started_at)}` : `Доброе утро, ${user.display_name.split(' ')[0]}! Начните день, чтобы коллеги видели, что вы на месте.`}
                  {day.paused_seconds ? ` · перерывы ${duration(day.paused_seconds)}` : ''}
                  {day.ended_at ? ` · конец в ${hm(day.ended_at)}` : ''}
                  {day.check?.work_start && day.status === 'off' ? ` · смена с ${day.check.work_start}` : ''}
                </p>
                <PresenceBadge presence={day.presence} method={day.presence_method} office={day.office} review={day.review} late={day.late_minutes} className="mt-2.5" />
                <PresenceHint day={day} />
                {day.report && <p className="mt-2 text-[14px] bg-raised rounded-xl px-3 py-2 whitespace-pre-wrap">{day.report}</p>}
              </div>
            </div>
            <div className="flex sm:flex-col gap-2 sm:w-52 flex-wrap">
              <DayButtons big onFinish={() => setFinishing(true)} />
            </div>
          </section>
        )}

        <section>
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <h2 className="font-bold text-[17px] flex-1">Табель</h2>
            {isAdmin && (
              <select className={`${inputClass} !h-8.5 !w-auto text-[13.5px]`} value={who || ''} onChange={(e) => { setReport(null); setWho(e.target.value || null) }} aria-label="Сотрудник">
                <option value="">Мой табель</option>
                {people.filter((p) => p.id !== user.id).map((p) => (
                  <option key={p.id} value={p.id}>{p.display_name}</option>
                ))}
              </select>
            )}
            {nav}
            <IconButton icon="download" label="Скачать табель (Excel)" onClick={exportCsv} disabled={!report?.days.length} className="!w-8.5 !h-8.5" />
          </div>
          {!report ? (
            <div className="py-10 grid place-items-center"><Spinner /></div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 mb-3">
                <Stat label="Отработано" value={duration(report.total_seconds)} hint={avg ? `в среднем ${duration(avg)}` : undefined} />
                <Stat label="Рабочих дней" value={report.days_worked} hint={report.office_days || report.remote_days ? `офис ${report.office_days} · удал. ${report.remote_days}` : undefined} />
                <Stat label="Опоздания" value={report.late_days || '—'} tone={report.late_days ? 'bad' : undefined} hint={report.late_minutes ? `всего ${duration(report.late_minutes * 60)}` : undefined} />
                <Stat label="Вне офиса" value={report.outside_days || '—'} hint={report.pending ? `на проверке: ${report.pending}` : undefined} />
              </div>
              {report.days.length === 0 ? (
                <p className="text-sm text-muted text-center py-6">За этот месяц записей нет</p>
              ) : (
                <ul className="bg-panel rounded-2xl border border-line divide-y divide-line overflow-hidden">
                  {report.days.map((d, i) => {
                    const p = PRESENCE[d.presence]
                    return (
                      <li key={d.id}>
                        <button type="button" onClick={() => setDetail(d.id)} className="row-in w-full text-left px-4 py-2.5 hover:bg-hover/60 cursor-pointer" style={i < 14 ? { animationDelay: `${i * 22}ms` } : undefined}>
                          <div className="flex items-center gap-3 text-[14px]">
                            <span className="w-24 shrink-0 font-semibold">
                              {weekdayShort(parseYmd(d.day))}, {dayMonth(parseYmd(d.day))}
                            </span>
                            <span className="text-muted flex-1 min-w-0 truncate tabular-nums">
                              {hm(d.started_at)} – {d.ended_at ? hm(d.ended_at) : '…'}
                              {d.paused_seconds ? ` · перерыв ${duration(d.paused_seconds)}` : ''}
                            </span>
                            {p && <span className="shrink-0" style={{ color: p.color }} title={p.label}><Icon name={p.icon} className="w-4 h-4" /></span>}
                            {d.late_minutes > 0 && <span className="text-[11.5px] font-bold text-[#c27a12] shrink-0">+{d.late_minutes}м</span>}
                            {d.review && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: REVIEW[d.review].color }} title={REVIEW[d.review].label} />}
                            {d.auto_closed && <Icon name="timer" className="w-4 h-4 text-[#c27a12] shrink-0" />}
                            <span className={`font-bold tabular-nums ${d.review === 'rejected' ? 'line-through text-faint' : ''}`}>{duration(d.worked_seconds)}</span>
                          </div>
                          <div className="h-1 rounded-full bg-raised mt-1.5 overflow-hidden">
                            <div className="h-full rounded-full" style={{ width: `${Math.min(100, (d.worked_seconds / (9 * 3600)) * 100)}%`, background: d.worked_seconds >= TARGET ? 'var(--ok)' : '#e0901b' }} />
                          </div>
                          {d.report && <p className="text-[13px] text-muted mt-1.5 whitespace-pre-wrap line-clamp-2">{d.report}</p>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}
        </section>
      </div>
      <FinishDayModal open={finishing} onClose={() => setFinishing(false)} worked={live} onFinish={finish} />
      {detail && <DayDetail dayId={detail} onClose={() => setDetail(null)} onChanged={() => setReloadKey((k) => k + 1)} />}
    </div>
  )
}

// ---------- кто на работе ----------

const Team = () => {
  const { isAdmin, toast } = useApp()
  const [data, setData] = useState(null)
  const [detail, setDetail] = useState(null)
  const [filter, setFilter] = useState('all')
  const load = useCallback(() => api.get('/api/timeman/team').then(setData).catch((e) => toast(e.message, 'error')), [toast])
  useEffect(() => {
    load()
    // Обновляем раз в 30 секунд и только когда вкладка видна.
    const id = setInterval(() => document.visibilityState === 'visible' && load(), 30_000)
    return () => clearInterval(id)
  }, [load])
  const review = async (m, decision) => {
    try {
      await api.post(`/api/timeman/days/${m.day_id}/review`, { decision })
      load()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  if (!data) return <div className="flex-1 grid place-items-center"><Spinner /></div>
  const order = { working: 0, paused: 1, done: 2, off: 3 }
  const all = [...data.members].sort((a, b) => (b.review === 'pending') - (a.review === 'pending') || !!a.absence - !!b.absence || order[a.status] - order[b.status])
  const list = all.filter((m) =>
    filter === 'office' ? m.presence === 'office' && m.status !== 'done' : filter === 'late' ? m.late_minutes : filter === 'pending' ? m.review === 'pending' : filter === 'away' ? m.absence || m.status === 'off' : true,
  )
  const chips = [
    { id: 'all', label: 'Все', count: data.members.length },
    { id: 'office', label: 'В офисе', count: data.in_office },
    { id: 'late', label: 'Опоздали', count: data.late, alert: data.late > 0 },
    isAdmin && { id: 'pending', label: 'На проверке', count: data.pending, alert: data.pending > 0 },
    { id: 'away', label: 'Нет на месте' },
  ].filter(Boolean)
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 mb-4">
          <Stat label="Работают" value={data.working} tone="ok" />
          <Stat label="В офисе" value={data.in_office} />
          <Stat label="Опоздали сегодня" value={data.late || '—'} tone={data.late ? 'bad' : undefined} />
          <Stat label="Отсутствуют" value={data.absent} />
        </div>
        <Segmented items={chips} value={filter} onChange={setFilter} className="mb-3" />
        {list.length === 0 ? (
          <p className="text-sm text-muted text-center py-8">Никого</p>
        ) : (
          <ul className="bg-panel rounded-2xl border border-line divide-y divide-line overflow-hidden">
            {list.map((m, i) => {
              const st = dayState(m.status)
              const ab = m.absence && ABSENCE_KINDS[m.absence.kind]
              return (
                <li key={m.user.id} className="row-in flex items-center gap-3 px-4 py-3 flex-wrap sm:flex-nowrap" style={i < 14 ? { animationDelay: `${i * 22}ms` } : undefined}>
                  <Avatar src={m.user.avatar} name={m.user.display_name} id={m.user.id} size={40} online={m.user.online} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold truncate">{m.user.display_name}</span>
                    <span className="block text-[12.5px] text-muted truncate">{[m.user.position, m.user.department].filter(Boolean).join(', ') || '—'}</span>
                    {!ab && <PresenceBadge presence={m.status === 'off' ? null : m.presence} method={m.method} office={m.office} review={m.review} late={m.late_minutes} className="mt-1" />}
                  </span>
                  {ab ? (
                    <span className="text-[12.5px] font-semibold rounded-full px-2.5 py-1 shrink-0" style={{ background: `${ab.color}1f`, color: ab.color }}>
                      {ab.emoji} {ab.label} до {dayMonth(parseYmd(m.absence.until))}
                    </span>
                  ) : (
                    <span className="text-right shrink-0 ml-auto">
                      <span className="block text-[12.5px] font-bold" style={{ color: st.color }}>● {st.label}</span>
                      {m.started_at && <span className="block text-[12px] text-muted tabular-nums">с {hm(m.started_at)} · {duration(m.worked_seconds)}</span>}
                    </span>
                  )}
                  {isAdmin && m.day_id && (
                    <span className="flex gap-1 shrink-0">
                      {m.review === 'pending' && (
                        <>
                          <IconButton icon="check" label="Засчитать день" onClick={() => review(m, 'approved')} className="!w-8.5 !h-8.5 text-ok" />
                          <IconButton icon="x" label="Не засчитывать" onClick={() => review(m, 'rejected')} className="!w-8.5 !h-8.5 text-danger" />
                        </>
                      )}
                      <IconButton icon="history" label="Журнал дня" onClick={() => setDetail(m.day_id)} className="!w-8.5 !h-8.5" />
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {detail && <DayDetail dayId={detail} onClose={() => setDetail(null)} onChanged={load} />}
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
  const { isAdmin } = useApp()
  const [tab, setTab] = useState('me')
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const nav = <MonthNav month={month} onChange={setMonth} />
  const items = [
    { id: 'me', label: 'Мой день', icon: 'clock' },
    { id: 'team', label: 'Кто на работе', icon: 'users' },
    { id: 'absences', label: 'Отсутствия', icon: 'sunrise' },
    isAdmin && { id: 'summary', label: 'Сводка', icon: 'chart' },
    isAdmin && { id: 'offices', label: 'Офисы', icon: 'building' },
  ].filter(Boolean)
  return (
    <div className="flex-1 min-w-0 flex flex-col bg-bg">
      <PageHeader title="Рабочее время" subtitle="Учёт дня с проверкой присутствия, команда и табель" icon="clock">
        <Segmented value={tab} onChange={setTab} items={items} />
      </PageHeader>
      <div key={tab} className="flex-1 min-h-0 flex flex-col tab-swap">
        {tab === 'me' && <MyDay month={month} nav={nav} />}
        {tab === 'team' && <Team />}
        {tab === 'absences' && <Absences />}
        {tab === 'summary' && isAdmin && <Summary month={month} nav={nav} />}
        {tab === 'offices' && isAdmin && <Offices />}
      </div>
    </div>
  )
}

export default Timeman
