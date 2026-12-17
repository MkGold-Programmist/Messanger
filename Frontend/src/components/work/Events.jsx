import { tr } from '../../lib/i18n.js'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { dayMonth, EVENT_COLORS, hm, weekdayShort, workChanged, ymd } from '../../lib/work'
import { Avatar, Button, Field, inputClass, Modal, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import { PeopleField } from './ui'

const RSVP = {
  accepted: { get label() { return tr('Пойду') }, color: '#1f9d55', icon: '✓' },
  maybe: { get label() { return tr('Возможно') }, color: '#e0901b', icon: '?' },
  declined: { get label() { return tr('Не пойду') }, color: '#d71f2b', icon: '✕' },
  pending: { get label() { return tr('Не ответил(а)') }, color: '#ab9fa1', icon: '…' },
}

const pad = (n) => String(n).padStart(2, '0')
const timeOf = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const combine = (day, time) => new Date(`${day}T${time || '00:00'}`)

// Ближайшие полчаса: 10:12 → 10:30.
const nextSlot = () => {
  const d = new Date()
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0)
  return d
}

const DURATIONS = [
  { get label() { return tr('15 мин') }, min: 15 },
  { get label() { return tr('30 мин') }, min: 30 },
  { get label() { return tr('1 час') }, min: 60 },
  { get label() { return tr('2 часа') }, min: 120 },
]

/**
 * Создание и правка встречи. initial: { start: Date, chat_id, chatTitle, deal_id, title }
 * Показывает занятость приглашённых, чтобы не ставить встречу поверх чужих.
 */
export const EventForm = ({ open, onClose, initial = {}, event = null, onSaved }) => {
  const { user, toast } = useApp()
  const editing = !!event
  const [[startInit, endInit]] = useState(() => {
    const s = event ? new Date(event.starts_at) : initial.start || nextSlot()
    return [s, event ? new Date(event.ends_at) : new Date(s.getTime() + 3600e3)]
  })
  const [title, setTitle] = useState(event?.title || initial.title || '')
  const [day, setDay] = useState(ymd(startInit))
  const [from, setFrom] = useState(timeOf(startInit))
  const [to, setTo] = useState(timeOf(endInit))
  const [allDay, setAllDay] = useState(event?.all_day || false)
  const [location, setLocation] = useState(event?.location || '')
  const [description, setDescription] = useState(event?.description || initial.description || '')
  const [color, setColor] = useState(event?.color || 'red')
  const [people, setPeople] = useState(event ? event.attendees.map((a) => a.user) : initial.people || [])
  const [busy, setBusy] = useState({})
  const [saving, setSaving] = useState(false)

  const start = allDay ? combine(day, '00:00') : combine(day, from)
  const end = allDay ? combine(day, '23:59') : combine(day, to)
  const startIso = start.toISOString()
  const endIso = end.toISOString()
  const ids = people.map((p) => p.id).join(',')

  // Занятость приглашённых в выбранный день.
  useEffect(() => {
    if (!ids) return
    const d0 = combine(day, '00:00')
    const d1 = new Date(d0.getTime() + 864e5)
    const t = setTimeout(() => {
      api
        .get('/api/calendar/busy', { user_ids: ids, start: d0.toISOString(), end: d1.toISOString() })
        .then(setBusy)
        .catch(() => {})
    }, 250)
    return () => clearTimeout(t)
  }, [ids, day])

  const conflicts = useMemo(() => {
    const s = new Date(startIso).getTime()
    const e = new Date(endIso).getTime()
    return people.filter((p) =>
      (busy[p.id] || []).some((b) => {
        if (event && b.start === event.starts_at && b.end === event.ends_at) return false
        return new Date(b.start).getTime() < e && new Date(b.end).getTime() > s
      }),
    )
  }, [busy, people, startIso, endIso, event])

  const setDuration = (min) => {
    const s = combine(day, from)
    setTo(timeOf(new Date(s.getTime() + min * 60e3)))
  }

  const save = async () => {
    if (!title.trim()) return toast(tr("Назовите встречу"), 'error')
    if (end <= start) return toast(tr("Окончание должно быть позже начала"), 'error')
    setSaving(true)
    const body = {
      title: title.trim(),
      description: description.trim() || null,
      location: location.trim() || null,
      starts_at: startIso,
      ends_at: endIso,
      all_day: allDay,
      color,
      attendee_ids: people.map((p) => p.id).filter((id) => id !== user.id),
    }
    try {
      const saved = editing
        ? await api.patch(`/api/calendar/events/${event.id}`, body)
        : await api.post('/api/calendar/events', { ...body, chat_id: initial.chat_id || null, deal_id: initial.deal_id || null })
      toast(editing ? tr("Встреча обновлена") : saved.attendees.length ? tr("Приглашения отправлены: {value0}", { value0: saved.attendees.length }) : tr("Встреча добавлена"))
      workChanged()
      onSaved?.(saved)
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={editing ? tr("Изменить встречу") : tr("Новая встреча")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button onClick={save} loading={saving}>{editing ? tr("Сохранить") : tr("Пригласить")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {initial.chatTitle && (
          <p className="flex items-center gap-2 text-[13px] text-muted bg-raised rounded-xl px-3 py-2">
            <Icon name="users" className="w-4 h-4" /> {tr("Будут приглашены все участники «")}{initial.chatTitle}»
          </p>
        )}
        <input className={`${inputClass} !h-12 text-[17px] font-semibold`} placeholder={tr("Название встречи")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus aria-label={tr("Название встречи")} />
        <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
          <Field label={tr("Дата")}>
            <input type="date" className={inputClass} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 h-11 cursor-pointer text-[14px] font-semibold">
            {tr("Весь день")} <Toggle checked={allDay} onChange={setAllDay} />
          </label>
        </div>
        {!allDay && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr("Начало")}>
                <input type="time" className={inputClass} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} step={300} />
              </Field>
              <Field label={tr("Конец")}>
                <input type="time" className={inputClass} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} step={300} />
              </Field>
            </div>
            <div className="flex flex-wrap gap-1.5 -mt-2">
              {DURATIONS.map((d) => (
                <button key={d.min} type="button" onClick={() => setDuration(d.min)} className="h-7 px-2.5 rounded-full text-[12.5px] font-semibold border border-line hover:bg-hover cursor-pointer">
                  {d.label}
                </button>
              ))}
            </div>
          </>
        )}
        {!initial.chat_id && <PeopleField label={tr("Участники")} value={people} onChange={setPeople} exclude={[user.id]} addLabel="Пригласить" />}
        {conflicts.length > 0 && (
          <p className="text-[13px] rounded-xl px-3 py-2 bg-[#e0901b]/12 text-[#b86e0c] font-medium">
            {tr("⚠️ В это время заняты:")} {conflicts.map((c) => c.display_name).join(', ')}
          </p>
        )}
        {people.length > 0 && conflicts.length === 0 && Object.keys(busy).length > 0 && (
          <p className="text-[13px] text-ok font-medium">{tr("✓ Все участники свободны в это время")}</p>
        )}
        <Field label={tr("Место или ссылка")}>
          <input className={inputClass} value={location} onChange={(e) => setLocation(e.target.value)} placeholder={tr("Переговорная 2 или ссылка на звонок")} maxLength={300} />
        </Field>
        <Field label={tr("Повестка")}>
          <textarea className={`${inputClass} !h-auto min-h-20 py-2.5`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} placeholder={tr("Что обсудим")} />
        </Field>
        <div>
          <span className="block text-[13px] font-semibold text-muted mb-1.5">{tr("Цвет")}</span>
          <div className="flex gap-2">
            {Object.entries(EVENT_COLORS).map(([id, c]) => (
              <button
                key={id}
                type="button"
                onClick={() => setColor(id)}
                aria-label={tr("Цвет {value0}", { value0: id })}
                className={`w-8 h-8 rounded-full cursor-pointer transition ${color === id ? 'ring-2 ring-offset-2 ring-offset-panel' : ''}`}
                style={{ background: c, '--tw-ring-color': c }}
              />
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}

// Подробности встречи: ответ на приглашение, участники, правка и отмена.
export const EventCard = ({ event, onClose, onChanged }) => {
  const { toast } = useApp()
  const navigate = useNavigate()
  const [ev, setEv] = useState(event)
  const [editing, setEditing] = useState(false)

  const apply = (e) => {
    setEv(e)
    onChanged?.(e)
    workChanged()
  }

  const respond = async (status) => {
    try {
      apply(await api.post(`/api/calendar/events/${ev.id}/respond`, { status }))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const cancel = async () => {
    if (!window.confirm(tr("Отменить встречу? Участники получат уведомление."))) return
    try {
      apply(await api.post(`/api/calendar/events/${ev.id}/cancel`))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const remove = async () => {
    if (!window.confirm(tr("Удалить встречу из календаря?"))) return
    try {
      await api.del(`/api/calendar/events/${ev.id}`)
      onChanged?.(null, ev.id)
      workChanged()
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  const color = EVENT_COLORS[ev.color] || EVENT_COLORS.red
  const counts = ev.attendees.reduce((a, x) => ({ ...a, [x.status]: (a[x.status] || 0) + 1 }), {})
  const isAttendee = ev.my_status && ev.my_status !== 'organizer'

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Встреча")}
      footer={
        ev.can_edit &&
        !ev.cancelled && (
          <>
            <Button variant="danger" onClick={cancel}>{tr("Отменить встречу")}</Button>
            <Button variant="soft" onClick={() => setEditing(true)}>
              <Icon name="edit" className="w-4 h-4" /> {tr("Изменить")}
            </Button>
          </>
        )
      }
    >
      <div className="flex gap-3">
        <span className="w-1.5 rounded-full shrink-0" style={{ background: color }} />
        <div className="min-w-0 flex-1">
          <h3 className={`font-display font-bold text-[19px] leading-snug break-words ${ev.cancelled ? 'line-through text-muted' : ''}`}>{ev.title}</h3>
          {ev.cancelled && <p className="text-[13px] text-danger font-semibold">{tr("Встреча отменена")}</p>}
          <p className="text-[14px] text-muted mt-1">
            {weekdayShort(ev.starts_at)}, {dayMonth(ev.starts_at)} · {ev.all_day ? tr("весь день") : `${hm(ev.starts_at)}–${hm(ev.ends_at)}`}
          </p>
          {ev.location && (
            <p className="text-[14px] mt-1 break-words">
              📍 {/^https?:\/\//.test(ev.location) ? <a href={ev.location} target="_blank" rel="noreferrer" className="text-accent-ink hover:underline">{ev.location}</a> : ev.location}
            </p>
          )}
        </div>
      </div>

      {isAttendee && !ev.cancelled && (
        <div className="mt-4 rounded-2xl bg-raised p-3">
          <p className="text-[13px] font-semibold text-muted mb-2">{tr("Вы пойдёте?")}</p>
          <div className="flex gap-2">
            {['accepted', 'maybe', 'declined'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => respond(s)}
                className="flex-1 h-9 rounded-xl text-[13.5px] font-bold border transition cursor-pointer"
                style={ev.my_status === s ? { background: RSVP[s].color, color: '#fff', borderColor: RSVP[s].color } : { borderColor: 'var(--line)' }}
              >
                {RSVP[s].label}
              </button>
            ))}
          </div>
        </div>
      )}

      {ev.description && <p className="mt-4 text-[14.5px] whitespace-pre-wrap break-words">{ev.description}</p>}

      <div className="mt-4">
        <p className="text-[13px] font-bold text-muted mb-2">
          {tr("Участники ·")} {ev.attendees.length + 1}
          {counts.accepted ? <span className="normal-case font-semibold text-ok"> · {counts.accepted} {tr("придут")}</span> : null}
        </p>
        <ul className="space-y-1.5">
          {ev.organizer && (
            <li className="flex items-center gap-2.5">
              <Avatar src={ev.organizer.avatar} name={ev.organizer.display_name} id={ev.organizer.id} size={32} />
              <span className="flex-1 truncate font-medium">{ev.organizer.display_name}</span>
              <span className="text-[12px] font-semibold text-accent-ink">{tr("организатор")}</span>
            </li>
          )}
          {ev.attendees.map((a) => (
            <li key={a.user.id} className="flex items-center gap-2.5">
              <Avatar src={a.user.avatar} name={a.user.display_name} id={a.user.id} size={32} />
              <span className="flex-1 truncate">{a.user.display_name}</span>
              <span className="text-[12px] font-semibold" style={{ color: RSVP[a.status].color }}>
                {RSVP[a.status].icon} {RSVP[a.status].label}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap gap-3 mt-4 text-[13.5px] font-semibold">
        {ev.chat_id && (
          <button type="button" className="text-accent-ink inline-flex items-center gap-1 cursor-pointer hover:underline" onClick={() => navigate(`/c/${ev.chat_id}`)}>
            <Icon name="chat" className="w-4 h-4" /> {tr("Открыть чат")}
          </button>
        )}
        {ev.deal_id && (
          <button type="button" className="text-accent-ink inline-flex items-center gap-1 cursor-pointer hover:underline" onClick={() => navigate(`/crm/${ev.deal_id}`)}>
            <Icon name="briefcase" className="w-4 h-4" /> {tr("Сделка")}
          </button>
        )}
        {ev.can_edit && (
          <button type="button" className="text-muted hover:text-danger ml-auto cursor-pointer" onClick={remove}>
            {tr("Удалить")}
          </button>
        )}
      </div>
      {editing && <EventForm open event={ev} onClose={() => setEditing(false)} onSaved={apply} />}
    </Modal>
  )
}
