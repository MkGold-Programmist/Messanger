import { tr } from '../lib/i18n.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { addDays, dayMonth, EVENT_COLORS, hm, monthTitle, sameYmd, startOfWeek, weekdayShort, ymd } from '../lib/work'
import { Button, Empty, IconButton, Spinner } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import { PageHeader, Segmented } from '../components/work/ui'
import HScroll from '../components/ui/HScroll'
import { EventCard, EventForm } from '../components/work/Events'

const HOUR = 52 // высота часа в пикселях

// Раскладка пересекающихся встреч дня по колонкам.
const layoutDay = (events, day) => {
  const d0 = new Date(day).getTime()
  const d1 = d0 + 864e5
  const items = events
    .map((e) => {
      const s = Math.max(new Date(e.starts_at).getTime(), d0)
      const f = Math.min(new Date(e.ends_at).getTime(), d1)
      return { e, s, f: Math.max(f, s + 15 * 60e3) }
    })
    .sort((a, b) => a.s - b.s || b.f - a.f)
  const out = []
  let cluster = []
  let clusterEnd = 0
  const flush = () => {
    const cols = []
    for (const it of cluster) {
      let c = cols.findIndex((end) => end <= it.s)
      if (c === -1) {
        c = cols.length
        cols.push(0)
      }
      cols[c] = it.f
      it.col = c
    }
    for (const it of cluster) out.push({ ...it, cols: cols.length })
    cluster = []
  }
  for (const it of items) {
    if (cluster.length && it.s >= clusterEnd) flush()
    cluster.push(it)
    clusterEnd = Math.max(clusterEnd, it.f)
  }
  if (cluster.length) flush()
  return out.map((it) => ({
    ...it,
    top: ((it.s - d0) / 36e5) * HOUR,
    height: Math.max(20, ((it.f - it.s) / 36e5) * HOUR - 2),
  }))
}

const EventChip = ({ e, onOpen, style, compact }) => {
  const c = EVENT_COLORS[e.color] || EVENT_COLORS.red
  const pending = e.my_status === 'pending'
  const declined = e.my_status === 'declined'
  return (
    <button
      type="button"
      onClick={(ev) => {
        ev.stopPropagation()
        onOpen(e)
      }}
      className={`text-left rounded-lg px-1.5 py-1 overflow-hidden cursor-pointer text-[12px] leading-tight border-l-[3px] hover:brightness-95 ${
        e.cancelled || declined ? 'opacity-50 line-through' : ''
      }`}
      style={{
        ...style,
        borderColor: c,
        background: pending ? 'var(--panel)' : `color-mix(in srgb, ${c} 16%, var(--panel))`,
        outline: pending ? `1.5px dashed ${c}` : 'none',
        outlineOffset: -1.5,
      }}
      title={e.title}
    >
      <span className="block font-bold truncate" style={{ color: c }}>
        {e.title}
      </span>
      {!compact && !e.all_day && (
        <span className="block text-muted truncate">
          {hm(e.starts_at)}–{hm(e.ends_at)}
          {e.location ? ` · ${e.location}` : ''}
        </span>
      )}
    </button>
  )
}

const WeekGrid = ({ days, events, now, onOpen, onCreate }) => {
  const scroller = useRef(null)
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = HOUR * 8 - 8
  }, [])
  const allDay = (day) => events.filter((e) => e.all_day && sameYmd(e.starts_at, day))
  const timed = (day) => {
    const d0 = new Date(day).getTime()
    return events.filter((e) => !e.all_day && new Date(e.starts_at).getTime() < d0 + 864e5 && new Date(e.ends_at).getTime() > d0)
  }
  const hasAllDay = days.some((d) => allDay(d).length)
  const nowDate = new Date(now)
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-panel">
      <div className="shrink-0 grid border-b border-line" style={{ gridTemplateColumns: '56px repeat(7, minmax(0, 1fr))' }}>
        <div />
        {days.map((d) => {
          const today = sameYmd(d, now)
          return (
            <div key={ymd(d)} className="py-2 text-center border-l border-line">
              <p className={`text-[11.5px] font-bold uppercase ${today ? 'text-accent-ink' : 'text-muted'}`}>{weekdayShort(d)}</p>
              <p className={`mx-auto mt-0.5 w-8 h-8 rounded-full grid place-items-center font-display font-bold text-[16px] ${today ? 'bg-accent text-accent-fg' : ''}`}>{d.getDate()}</p>
            </div>
          )
        })}
        {hasAllDay && (
          <>
            <div className="text-[10.5px] text-faint text-right pr-1.5 py-1">{tr("весь день")}</div>
            {days.map((d) => (
              <div key={ymd(d)} className="border-l border-line p-0.5 space-y-0.5 min-w-0">
                {allDay(d).map((e) => (
                  <EventChip key={e.id} e={e} onOpen={onOpen} compact style={{ width: '100%', display: 'block' }} />
                ))}
              </div>
            ))}
          </>
        )}
      </div>
      <div ref={scroller} className="flex-1 overflow-y-auto">
        <div className="grid relative" style={{ gridTemplateColumns: '56px repeat(7, minmax(0, 1fr))', height: HOUR * 24 }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="absolute right-1.5 text-[10.5px] text-faint -translate-y-1/2" style={{ top: h * HOUR }}>
                {h ? `${String(h).padStart(2, '0')}:00` : ''}
              </span>
            ))}
          </div>
          {days.map((d) => {
            const today = sameYmd(d, now)
            return (
              <div
                key={ymd(d)}
                className={`relative border-l border-line ${today ? 'bg-accent-soft/40' : ''}`}
                onClick={(ev) => {
                  const rect = ev.currentTarget.getBoundingClientRect()
                  const minutes = Math.floor(((ev.clientY - rect.top) / HOUR) * 2) * 30
                  const start = new Date(d)
                  start.setMinutes(minutes)
                  onCreate(start)
                }}
                role="presentation"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h} className="absolute inset-x-0 border-t border-line/70" style={{ top: h * HOUR }} />
                ))}
                {layoutDay(timed(d), d).map((it) => (
                  <EventChip
                    key={it.e.id}
                    e={it.e}
                    onOpen={onOpen}
                    compact={it.height < 34}
                    style={{ position: 'absolute', top: it.top, height: it.height, left: `calc(${(it.col / it.cols) * 100}% + 2px)`, width: `calc(${100 / it.cols}% - 4px)` }}
                  />
                ))}
                {today && (
                  <div className="absolute inset-x-0 z-10 pointer-events-none" style={{ top: ((nowDate.getHours() * 60 + nowDate.getMinutes()) / 60) * HOUR }}>
                    <div className="h-0.5 bg-accent relative">
                      <span className="absolute -left-1 -top-1 w-2.5 h-2.5 rounded-full bg-accent" />
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

const Agenda = ({ days, events, now, onOpen, onCreate }) => (
  <div className="flex-1 overflow-y-auto">
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-4 space-y-4">
      {days.map((d) => {
        const list = events.filter((e) => sameYmd(e.starts_at, d) || (new Date(e.starts_at) < d && new Date(e.ends_at) > d))
        const today = sameYmd(d, now)
        return (
          <section key={ymd(d)}>
            <h3 className={`flex items-center gap-2 text-[13px] font-bold mb-1.5 ${today ? 'text-accent-ink' : 'text-muted'}`}>
              {weekdayShort(d)}, {dayMonth(d)}
              {today && <span className="normal-case bg-accent text-accent-fg rounded-full px-2 py-px text-[11px]">{tr("сегодня")}</span>}
              <button
                type="button"
                onClick={() => {
                  const s = new Date(d)
                  s.setHours(10)
                  onCreate(s)
                }}
                className="ml-auto text-faint hover:text-accent-ink cursor-pointer normal-case font-semibold"
                aria-label={tr("Встреча на {value0}", { value0: dayMonth(d) })}
              >
                +
              </button>
            </h3>
            {list.length === 0 ? (
              <p className="text-[13px] text-faint pl-1">{tr("Свободный день")}</p>
            ) : (
              <ul className="bg-panel rounded-2xl border border-line divide-y divide-line overflow-hidden">
                {list.map((e) => {
                  const c = EVENT_COLORS[e.color] || EVENT_COLORS.red
                  return (
                    <li key={e.id}>
                      <button type="button" onClick={() => onOpen(e)} className="w-full flex items-center gap-3 px-3.5 py-3 hover:bg-hover text-left cursor-pointer">
                        <span className="w-14 shrink-0 text-[13px] font-semibold tabular-nums">{e.all_day ? tr("весь день") : hm(e.starts_at)}</span>
                        <span className="w-1 self-stretch rounded-full shrink-0" style={{ background: c }} />
                        <span className="flex-1 min-w-0">
                          <span className={`block font-semibold truncate ${e.cancelled ? 'line-through text-muted' : ''}`}>{e.title}</span>
                          <span className="block text-[12.5px] text-muted truncate">
                            {e.all_day ? '' : tr("до {value0} · ", { value0: hm(e.ends_at) })}
                            {e.attendees.length + 1} {tr("участн.")}{e.location ? ` · ${e.location}` : ''}
                          </span>
                        </span>
                        {e.my_status === 'pending' && <span className="text-[11px] font-bold text-accent-fg bg-accent rounded-full px-2 py-0.5 shrink-0">{tr("ответьте")}</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  </div>
)

const Calendar = () => {
  const { toast } = useApp()
  const [params, setParams] = useSearchParams()
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [view, setView] = useState(() => (window.matchMedia('(min-width: 900px)').matches ? 'week' : 'agenda'))
  const [events, setEvents] = useState(null)
  const [invites, setInvites] = useState([])
  const [now, setNow] = useState(() => Date.now())
  const [form, setForm] = useState(null)
  const [opened, setOpened] = useState(null)

  // Пришли из чата или сделки: сразу открываем форму встречи.
  useEffect(() => {
    const chat = params.get('chat')
    const deal = params.get('deal')
    if (!chat && !deal) return
    setForm({
      chat_id: chat || null,
      chatTitle: params.get('chatTitle') || null,
      deal_id: deal ? Number(deal) : null,
      title: params.get('title') || '',
    })
    setParams({}, { replace: true })
  }, [params, setParams])

  // «Создать встречу» из меню сообщения: название, описание и участники уже заполнены.
  const location = useLocation()
  const navigate = useNavigate()
  const eventDraft = location.state?.eventDraft
  useEffect(() => {
    if (!eventDraft) return
    setForm(eventDraft)
    navigate(location.pathname, { replace: true, state: null })
  }, [eventDraft, navigate, location.pathname])

  // Из глобального поиска: открываем карточку встречи и неделю с ней.
  const openEventId = location.state?.openEvent
  useEffect(() => {
    if (!openEventId) return
    navigate(location.pathname, { replace: true, state: null })
    api
      .get(`/api/calendar/events/${openEventId}`)
      .then((e) => {
        setWeekStart(startOfWeek(new Date(e.starts_at)))
        setOpened(e)
      })
      .catch((e) => toast(e.message, 'error'))
  }, [openEventId, navigate, location.pathname, toast])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart])

  const load = useCallback(() => {
    api
      .get('/api/calendar/events', { start: weekStart.toISOString(), end: addDays(weekStart, 7).toISOString() })
      .then(setEvents)
      .catch((e) => toast(e.message, 'error'))
    const from = new Date()
    api
      .get('/api/calendar/events', { start: from.toISOString(), end: addDays(from, 90).toISOString() })
      .then((list) => setInvites(list.filter((e) => e.my_status === 'pending' && !e.cancelled)))
      .catch(() => {})
  }, [weekStart, toast])

  useEffect(load, [load])

  const onChanged = (e, removedId) => {
    setEvents((list) => {
      if (!list) return list
      if (!e) return list.filter((x) => x.id !== removedId)
      return list.some((x) => x.id === e.id) ? list.map((x) => (x.id === e.id ? e : x)) : [...list, e]
    })
    setInvites((l) => l.map((x) => (e && x.id === e.id ? e : x)).filter((x) => x.id !== removedId && x.my_status === 'pending' && !x.cancelled))
  }

  const respond = async (e, status) => {
    try {
      onChanged(await api.post(`/api/calendar/events/${e.id}/respond`, { status }))
      window.dispatchEvent(new Event('bastion:work'))
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  const end = addDays(weekStart, 6)
  const title =
    weekStart.getMonth() === end.getMonth() ? monthTitle(weekStart) : `${dayMonth(weekStart)} — ${dayMonth(end)} ${end.getFullYear()}`
  const thisWeek = sameYmd(weekStart, startOfWeek(new Date(now)))

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-bg">
      <PageHeader
        title={tr("Календарь")}
        subtitle={title}
        icon="calendar"
        actions={
          <Button onClick={() => setForm({})} className="!h-9">
            <Icon name="plus" className="w-4 h-4" /> <span className="hidden sm:inline">{tr("Встреча")}</span>
          </Button>
        }
      >
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            <IconButton icon="back" label={tr("Предыдущая неделя")} onClick={() => setWeekStart((w) => addDays(w, -7))} className="!w-8.5 !h-8.5" />
            <button
              type="button"
              disabled={thisWeek}
              onClick={() => setWeekStart(startOfWeek(new Date()))}
              className="h-8.5 px-3 rounded-full border border-line text-[13px] font-semibold hover:bg-hover disabled:opacity-50 cursor-pointer"
            >
              {tr("Сегодня")}
            </button>
            <IconButton icon="chevron" label={tr("Следующая неделя")} onClick={() => setWeekStart((w) => addDays(w, 7))} className="!w-8.5 !h-8.5" />
          </div>
          <Segmented
            className="ml-auto"
            value={view}
            onChange={setView}
            items={[
              { id: 'week', label: tr('Неделя'), icon: 'grid' },
              { id: 'agenda', label: tr('Повестка'), icon: 'list' },
            ]}
          />
        </div>
      </PageHeader>

      {invites.length > 0 && (
        <div className="shrink-0 px-4 sm:px-6 py-2.5 bg-accent-soft border-b border-line">
          <p className="text-[12.5px] font-bold text-accent-ink mb-1.5">{tr("Приглашения без ответа ·")} {invites.length}</p>
          <HScroll innerClassName="gap-2">
            {invites.map((e) => (
              <div key={e.id} className="shrink-0 w-72 bg-panel rounded-xl border border-line p-2.5">
                <button type="button" onClick={() => setOpened(e)} className="text-left w-full cursor-pointer">
                  <p className="font-semibold text-[14px] truncate">{e.title}</p>
                  <p className="text-[12.5px] text-muted truncate">
                    {weekdayShort(e.starts_at)}, {dayMonth(e.starts_at)} · {e.all_day ? tr("весь день") : hm(e.starts_at)} {tr("· от")} {e.organizer?.display_name}
                  </p>
                </button>
                <div className="flex gap-1.5 mt-2">
                  <button type="button" onClick={() => respond(e, 'accepted')} className="flex-1 h-7.5 rounded-lg bg-ok text-white text-[12.5px] font-bold cursor-pointer">{tr("Пойду")}</button>
                  <button type="button" onClick={() => respond(e, 'maybe')} className="flex-1 h-7.5 rounded-lg border border-line text-[12.5px] font-bold cursor-pointer">{tr("Возможно")}</button>
                  <button type="button" onClick={() => respond(e, 'declined')} className="flex-1 h-7.5 rounded-lg border border-line text-danger text-[12.5px] font-bold cursor-pointer">{tr("Нет")}</button>
                </div>
              </div>
            ))}
          </HScroll>
        </div>
      )}

      {!events ? (
        <div className="flex-1 grid place-items-center"><Spinner /></div>
      ) : view === 'week' ? (
        <WeekGrid days={days} events={events} now={now} onOpen={setOpened} onCreate={(start) => setForm({ start })} />
      ) : events.length === 0 ? (
        <Empty icon="calendar" title={tr("На этой неделе встреч нет")} text={tr("Назначьте встречу — участники получат приглашение и уведомление.")} action={<Button onClick={() => setForm({})}>{tr("Назначить встречу")}</Button>} />
      ) : (
        <Agenda days={days} events={events} now={now} onOpen={setOpened} onCreate={(start) => setForm({ start })} />
      )}

      {form && <EventForm open initial={form} onClose={() => setForm(null)} onSaved={load} />}
      {opened && <EventCard key={opened.id} event={opened} onClose={() => setOpened(null)} onChanged={onChanged} />}
    </div>
  )
}

export default Calendar
