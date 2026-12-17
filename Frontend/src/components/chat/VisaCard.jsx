import { tr } from '../../lib/i18n.js'
import { useState } from 'react'
import { deadlineLabel, timeHM } from '../../lib/format'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'

const STAMP = {
  approved: { text: 'Согласовано', cls: 'text-ok' },
  rejected: { text: 'Отклонено', cls: 'text-danger' },
  done: { text: 'Ознакомлены', cls: 'text-fg' },
}

const DECISION_LABEL = { ack: 'ознакомлен(а)', approved: 'согласовал(а)', rejected: 'отклонил(а)', done: 'выполнил(а)' }

/*
  «Виза» — запрос ознакомления или согласования прямо в сообщении.
  Сегментная шкала показывает каждого, от кого ждут отметку; когда все
  отметились, на карточку ложится штамп.
*/
const VisaCard = ({ request, mine, onDecide }) => {
  const [open, setOpen] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const isApprove = request.kind === 'approve'
  const done = request.decisions.length
  const isTask = request.kind === 'task'
  const stamp = isTask && request.status === 'done' ? { text: 'Выполнено', cls: 'text-ok' } : STAMP[request.status]

  const decide = async (decision, comment) => {
    setBusy(true)
    try {
      await onDecide(decision, comment)
      setRejecting(false)
    } finally {
      setBusy(false)
    }
  }

  const segments = [
    ...request.decisions.map((d) => (d.decision === 'rejected' ? 'bg-danger' : 'bg-ok')),
    ...request.waiting.map(() => 'bg-line'),
  ]

  return (
    <div
      className={`relative mt-1.5 mb-1 -mx-1 rounded-xl text-fg p-3 text-[14px] leading-snug ${mine ? 'visa-out' : 'bg-raised border border-line'}`}
    >
      {stamp && (
        <span className={`stamp animate-stamp absolute right-3 top-2.5 ${stamp.cls}`} aria-label={stamp.text}>
          {stamp.text}
        </span>
      )}
      <p className={`flex items-center gap-1.5 font-semibold ${stamp ? 'pr-32' : ''}`}>
        <Icon name={isTask ? 'check' : 'stamp'} className="w-4 h-4 text-accent-ink" />
        {isTask ? tr("Поручение{value0}", { value0: request.assignee ? ` → ${request.assignee.display_name}` : '' }) : isApprove ? tr("Нужно согласовать") : tr("Нужно ознакомиться")}
      </p>
      {request.deadline && (
        <p className={`mt-0.5 text-[13px] flex items-center gap-1 ${request.overdue ? 'text-danger font-semibold' : 'text-muted'}`}>
          <Icon name="calendar" className="w-3.5 h-3.5" />
          {request.overdue ? tr("срок истёк · ") : ''}
          {deadlineLabel(request.deadline)}
        </p>
      )}

      <div className="flex gap-[3px] mt-2.5" aria-hidden="true">
        {segments.map((cls, i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${cls}`} />
        ))}
      </div>
      <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1.5 text-[13px] text-muted hover:text-fg cursor-pointer flex items-center gap-1">
        {isTask ? (request.status === 'done' ? tr("Выполнено") : tr("В работе")) : tr("{value0} из {value1} {value2}", { value0: done, value1: request.required, value2: isApprove ? 'поставили визу' : 'ознакомились' })}
        <Icon name="chevron" className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>

      {open && (
        <ul className="mt-2 space-y-1.5">
          {request.decisions.map((d) => (
            <li key={d.user_id} className="flex items-start gap-2">
              <Avatar src={d.avatar} name={d.display_name} id={d.user_id} size={22} />
              <span className="flex-1 min-w-0 text-[13px]">
                <b className="font-semibold">{d.display_name}</b>{' '}
                <span className={d.decision === 'rejected' ? 'text-danger' : 'text-ok'}>{DECISION_LABEL[d.decision]}</span>
                <span className="text-faint"> · {timeHM(d.decided_at)}</span>
                {d.comment && <span className="block text-muted">«{d.comment}»</span>}
              </span>
            </li>
          ))}
          {request.waiting.map((w) => (
            <li key={w.user_id} className="flex items-center gap-2 text-[13px] text-muted">
              <Avatar src={w.avatar} name={w.display_name} id={w.user_id} size={22} />
              {w.display_name} {tr("— ждём")}
            </li>
          ))}
        </ul>
      )}

      {request.can_decide && !mine && (
        rejecting ? (
          <div className="mt-3">
            <input
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && reason.trim() && decide('rejected', reason)}
              placeholder={tr("Причина отказа")}
              maxLength={300}
              className="w-full h-9 px-3 rounded-lg bg-raised border border-line outline-none focus:border-accent text-[14px]"
            />
            <div className="flex gap-2 mt-2">
              <button type="button" disabled={!reason.trim() || busy} onClick={() => decide('rejected', reason)} className="flex-1 h-9 rounded-lg bg-danger text-white font-semibold disabled:opacity-50 cursor-pointer">
                {tr("Отклонить")}
              </button>
              <button type="button" onClick={() => setRejecting(false)} className="h-9 px-3 rounded-lg text-muted hover:bg-hover font-semibold cursor-pointer">
                {tr("Отмена")}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2 mt-3">
            {isTask ? (
              <button type="button" disabled={busy} onClick={() => decide('done')} className="flex-1 h-9 rounded-lg bg-accent text-accent-fg font-semibold hover:brightness-110 cursor-pointer disabled:opacity-50">
                {tr("Отметить выполненным")}
              </button>
            ) : isApprove ? (
              <>
                <button type="button" disabled={busy} onClick={() => decide('approved')} className="flex-1 h-9 rounded-lg bg-accent text-accent-fg font-semibold hover:brightness-110 cursor-pointer disabled:opacity-50">
                  {tr("Согласовать")}
                </button>
                <button type="button" disabled={busy} onClick={() => setRejecting(true)} className="flex-1 h-9 rounded-lg border border-line font-semibold hover:bg-hover cursor-pointer">
                  {tr("Отклонить")}
                </button>
              </>
            ) : (
              <button type="button" disabled={busy} onClick={() => decide('ack')} className="flex-1 h-9 rounded-lg bg-accent text-accent-fg font-semibold hover:brightness-110 cursor-pointer disabled:opacity-50">
                {tr("Ознакомлен(а)")}
              </button>
            )}
          </div>
        )
      )}
      {request.my_decision && (
        <p className="mt-2 text-[13px] text-muted">{tr("Ваша виза:")} <b className={request.my_decision === 'rejected' ? 'text-danger' : 'text-ok'}>{DECISION_LABEL[request.my_decision]}</b></p>
      )}
    </div>
  )
}

export default VisaCard
