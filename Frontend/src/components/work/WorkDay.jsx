import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { duration, hm } from '../../lib/work'
import { dayState, useWorkDay } from '../../lib/workday'
import { Button, inputClass, Modal } from '../ui/kit'
import Icon from '../ui/Icon'

export const FinishDayModal = ({ open, onClose, onFinish, worked }) => {
  const [report, setReport] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Завершить рабочий день"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Отмена</Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true)
              await onFinish(report.trim() || null)
              setBusy(false)
              onClose()
            }}
          >
            Завершить день
          </Button>
        </>
      }
    >
      <p className="text-[14px] text-muted mb-3">
        Сегодня отработано <b className="text-fg">{duration(worked)}</b>. Коротко опишите, что сделано, — отчёт увидит руководитель.
      </p>
      <textarea className={`${inputClass} !h-auto min-h-28 py-2.5`} value={report} onChange={(e) => setReport(e.target.value)} placeholder="• Закрыл задачи…&#10;• Провёл встречу…" maxLength={4000} autoFocus />
    </Modal>
  )
}

// Кнопка в боковой панели: статус дня и быстрые действия, как «Начать рабочий день» в Битрикс24.
export const WorkDayButton = () => {
  const { day, live, act } = useWorkDay()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [finish, setFinish] = useState(false)
  const box = useRef(null)

  useEffect(() => {
    if (!open) return
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  if (!day) return null
  const st = dayState(day.status)
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-14 py-1.5 rounded-xl flex flex-col items-center gap-0.5 hover:bg-hover cursor-pointer"
        title={st.label}
        aria-label={`Рабочий день: ${st.label}`}
      >
        <span className="relative">
          <Icon name="clock" className="w-[22px] h-[22px] text-muted" />
          <span className="absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full border-2 border-panel" style={{ background: st.color }} />
        </span>
        <span className="text-[10.5px] font-bold tabular-nums text-muted">{day.status === 'off' ? 'Начать' : duration(live, true).slice(0, -3)}</span>
      </button>
      {open && (
        <div className="absolute left-full bottom-0 ml-2 w-72 bg-panel rounded-2xl border border-line shadow-[var(--shadow)] p-4 z-50 animate-pop">
          <p className="text-[12px] font-bold uppercase tracking-wide" style={{ color: st.color }}>{st.label}</p>
          <p className="font-display font-bold text-[28px] tabular-nums mt-0.5">{duration(live, true)}</p>
          {day.started_at && <p className="text-[12.5px] text-muted">Начало в {hm(day.started_at)}{day.paused_seconds ? ` · перерывы ${duration(day.paused_seconds)}` : ''}</p>}
          <div className="flex flex-col gap-2 mt-3">
            {(day.status === 'off' || day.status === 'done') && (
              <Button onClick={() => act('start')} className="!bg-ok !text-white">
                <Icon name="play" className="w-4 h-4" /> {day.status === 'done' ? 'Продолжить день' : 'Начать рабочий день'}
              </Button>
            )}
            {day.status === 'working' && (
              <>
                <Button variant="soft" onClick={() => act('pause')}><Icon name="pause" className="w-4 h-4" /> Перерыв</Button>
                <Button onClick={() => setFinish(true)}><Icon name="stop" className="w-3.5 h-3.5" /> Завершить день</Button>
              </>
            )}
            {day.status === 'paused' && (
              <>
                <Button onClick={() => act('resume')} className="!bg-ok !text-white"><Icon name="play" className="w-4 h-4" /> Продолжить</Button>
                <Button variant="soft" onClick={() => setFinish(true)}>Завершить день</Button>
              </>
            )}
            <button type="button" onClick={() => { setOpen(false); navigate('/timeman') }} className="text-[13px] text-accent-ink font-semibold mt-1 cursor-pointer">
              Табель и команда →
            </button>
          </div>
        </div>
      )}
      <FinishDayModal open={finish} onClose={() => setFinish(false)} worked={live} onFinish={(report) => act('finish', { report })} />
    </div>
  )
}
