import { getLocale, tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { setDigestChecked, setDigestOpen } from '../../lib/overlays'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { deadlineLabel, timeHM } from '../../lib/format'
import { celebrationEmoji, celebrationTitle, digestSeenLocally, markDigestSeen } from '../../lib/social'
import { Avatar, Button } from '../ui/kit'
import Icon from '../ui/Icon'
import CongratsModal from '../social/Congrats'

// Ноль — приглушён, чтобы взгляд сразу падал на то, где что-то есть.
const Stat = ({ icon, value, label, alert = false, onClick }) => {
  const hot = alert && value > 0
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-start gap-1 p-3 rounded-2xl text-left cursor-pointer transition-colors ${hot ? 'bg-danger/10 text-danger hover:bg-danger/15' : 'bg-raised hover:bg-hover'}`}
    >
      <Icon name={icon} className={`w-[18px] h-[18px] ${hot ? '' : value ? 'text-fg' : 'text-faint'}`} />
      <span className={`text-[24px] font-bold leading-none tabular-nums ${value || hot ? '' : 'text-faint'}`}>{value}</span>
      <span className={`text-[12px] font-semibold ${hot ? '' : 'text-muted'}`}>{label}</span>
    </button>
  )
}

const Row = ({ left, title, sub, onClick, danger }) => (
  <button type="button" onClick={onClick} className="w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-hover text-left cursor-pointer">
    <span className={`w-14 shrink-0 text-[13px] font-bold tabular-nums ${danger ? 'text-danger' : 'text-accent-ink'}`}>{left}</span>
    <span className="min-w-0 flex-1">
      <span className="block text-[14px] font-semibold truncate">{title}</span>
      {sub && <span className="block text-[12px] text-muted truncate">{sub}</span>}
    </span>
    <Icon name="chevron" className="w-4 h-4 text-faint" />
  </button>
)

// «Утренняя сводка»: один раз в день после 9:00 — встречи, задачи, праздники коллег.
const Digest = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(false)
  const [congrats, setCongrats] = useState(null)
  const forced = new URLSearchParams(location.search).get('digest') === '1'

  useEffect(() => {
    let alive = true
    api
      .get('/api/digest')
      .then((d) => {
        if (!alive) return
        setData(d)
        if (d.enabled && d.due && !digestSeenLocally(d.date) && new Date().getHours() < 18) {
          setOpen(true)
          setDigestOpen(true) // сразу, до отрисовки — «Пока вас не было» не успеет вылезти поверх
        }
      })
      .catch(() => {})
      .finally(setDigestChecked)
    const show = () =>
      api
        .get('/api/digest')
        .then((d) => {
          if (!alive) return
          setData(d)
          setOpen(true)
        })
        .catch(() => {})
    window.addEventListener('bastion:digest', show)
    return () => {
      alive = false
      window.removeEventListener('bastion:digest', show)
    }
  }, [])

  useEffect(() => {
    if (forced) {
      setOpen(true)
      navigate(location.pathname, { replace: true })
    }
  }, [forced, navigate, location.pathname])

  const close = () => {
    setOpen(false)
    if (data) markDigestSeen(data.date)
  }
  const go = (to) => {
    close()
    navigate(to)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && !congrats && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    setDigestOpen(open && !!data)
    return () => setDigestOpen(false)
  }, [open, data])

  if (!open || !data) return null
  const d = data
  const empty = !d.meetings.length && !d.tasks_today.length && !d.overdue.length && !d.celebrations.length
  const today = new Date().toLocaleDateString(getLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
  const weekday = new Date().toLocaleDateString(getLocale(), { weekday: 'short' })

  return (
    <div className="fixed inset-0 z-[82] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={tr("Утренняя сводка")}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[3px] animate-fade" onClick={close} />
      <div className="relative w-full sm:max-w-lg max-h-[92dvh] flex flex-col bg-panel sm:rounded-3xl rounded-t-3xl shadow-[var(--shadow)] animate-sheet sm:animate-pop safe-bottom overflow-hidden">
        {/* Шапка — лист календаря: крупное число дня и приветствие на графите. */}
        <div className="relative flex items-center gap-4 px-5 pt-5 pb-5 bg-rail text-rail-fg">
          <span className="shrink-0 w-[68px] rounded-2xl overflow-hidden bg-white text-[#15171c] text-center shadow-[var(--shadow)]" aria-hidden="true">
            <span className="block bg-leaf-top text-white text-[11px] font-bold py-1 first-letter:uppercase">{weekday}</span>
            <span className="block font-brand font-bold text-[30px] leading-[44px] tabular-nums">{new Date().getDate()}</span>
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-rail-muted first-letter:uppercase">{today}</p>
            <h2 className="font-display text-[22px] font-bold leading-tight mt-0.5">{d.greeting}</h2>
            <p className="text-[14px] text-white/85 mt-1">
              {empty ? tr("Срочного ничего нет.") : tr("Вот что ждёт вас сегодня.")}
            </p>
          </div>
        </div>
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {d.my_celebration && (
            <div className="rounded-2xl p-3.5 bg-accent-soft text-accent-ink font-semibold flex items-center gap-3">
              <span className="text-3xl">{celebrationEmoji(d.my_celebration)}</span>
              {d.my_celebration.kind === 'birthday' ? tr("С днём рождения! Вся команда CompWork желает вам отличного дня!") : tr("Сегодня {value0} — спасибо, что вы с нами!", { value0: celebrationTitle(d.my_celebration) })}
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <Stat icon="calendar" value={d.meetings.length} label={tr("встреч")} onClick={() => go('/calendar')} />
            <Stat icon="tasks" value={d.tasks_today.length} label={tr("задач на сегодня")} onClick={() => go('/work')} />
            <Stat icon="flag" value={d.overdue.length} label={tr("просрочено")} alert onClick={() => go('/work')} />
            <Stat icon="chat" value={d.unread_chats} label={tr("чатов с новыми")} onClick={() => go('/')} />
            <Stat icon="eye" value={d.review} label={tr("ждут проверки")} onClick={() => go('/tasks')} />
            <Stat icon="funnel" value={d.open_deals} label={tr("сделок в работе")} onClick={() => go('/crm')} />
          </div>

          {d.meetings.length > 0 && (
            <section>
              <h3 className="text-[13px] font-bold text-muted mb-1">{tr("Встречи")}</h3>
              {d.meetings.map((m) => (
                <Row key={m.id} left={timeHM(m.starts_at)} title={m.title} sub={tr("до {value0}{value1}", { value0: timeHM(m.ends_at), value1: m.status === 'pending' ? ' · ждёт ответа' : '' })} onClick={() => go('/calendar')} />
              ))}
            </section>
          )}
          {(d.tasks_today.length > 0 || d.overdue.length > 0) && (
            <section>
              <h3 className="text-[13px] font-bold text-muted mb-1">{tr("Задачи")}</h3>
              {d.overdue.map((t) => (
                <Row key={t.id} danger left={tr("просроч.")} title={`${t.high_priority ? '🔥 ' : ''}${t.title}`} sub={deadlineLabel(t.deadline)} onClick={() => go(`/tasks/${t.id}`)} />
              ))}
              {d.tasks_today.map((t) => (
                <Row key={t.id} left={timeHM(t.deadline)} title={`${t.high_priority ? '🔥 ' : ''}${t.title}`} onClick={() => go(`/tasks/${t.id}`)} />
              ))}
            </section>
          )}
          {d.celebrations.length > 0 && (
            <section>
              <h3 className="text-[13px] font-bold text-muted mb-1">{tr("Сегодня празднуют")}</h3>
              {d.celebrations.map((c) => (
                <div key={`${c.kind}-${c.user.id}`} className="flex items-center gap-3 px-2 py-2">
                  <Avatar src={c.user.avatar} name={c.user.display_name} id={c.user.id} size={38} />
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14px] font-semibold truncate">{c.user.display_name}</span>
                    <span className="block text-[12px] text-muted">{celebrationEmoji(c)} {celebrationTitle(c)}</span>
                  </span>
                  <Button variant="soft" className="h-8 px-3 text-[13px]" onClick={() => setCongrats(c)}>{tr("Поздравить")}</Button>
                </div>
              ))}
            </section>
          )}
        </div>
        <div className="px-5 py-3 border-t border-line flex items-center gap-2">
          <button type="button" onClick={() => go('/settings')} className="text-[12.5px] text-muted hover:text-fg cursor-pointer mr-auto">{tr("Настроить сводку")}</button>
          <Button onClick={close}>{tr("Хорошего дня!")}</Button>
        </div>
      </div>
      {congrats && <CongratsModal celebration={congrats} onClose={() => setCongrats(null)} />}
    </div>
  )
}

export default Digest
