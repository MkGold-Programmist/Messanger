import { tr } from '../../lib/i18n.js'
import { useEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon'
import { dueShort } from '../../lib/commitments'

// Плашка «Договорённости» под сообщением: обещание или просьба со сроком.
// Нажатие раскрывает действия: готово (с ответом в чат), перенести, в задачи, «не договорённость».
export default function CommitmentChip({ c, mine, onAction }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const ref = useRef(null)
  // Меню закрывается по клику мимо и по Esc.
  useEffect(() => {
    if (!open) return
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const done = c.status === 'done'
  const overdue = !done && c.due_at && new Date(c.due_at) < new Date()
  const who = c.kind === 'request' && c.owner ? (c.mine ? 'вам' : c.owner.display_name.split(' ')[0]) : null
  const label = c.kind === 'promise' ? 'Обещание' : `Просьба${who ? ` · ${who}` : ''}`
  const run = async (action, body) => {
    setBusy(true)
    try {
      await onAction(action, body)
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }
  const tone = done ? 'pact-done' : overdue ? 'pact-late' : 'pact-open'
  return (
    <div ref={ref} className="mt-1.5 clear-both" data-no-menu>
      <button
        type="button"
        disabled={!c.can_act}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }}
        aria-expanded={open}
        className={`pact ${tone} ${mine ? 'pact-mine' : ''}`}
        title={c.can_act ? tr("Договорённость: нажмите, чтобы отметить") : tr("Договорённость")}
      >
        <span aria-hidden>{done ? '✅' : c.kind === 'promise' ? '🤝' : '📌'}</span>
        <span className="truncate">{label}</span>
        {c.due_at && <span className="pact-due">{done ? tr("выполнено") : `${overdue ? 'просрочено · ' : ''}${dueShort(c.due_at)}`}</span>}
        {!c.due_at && done && <span className="pact-due">{tr("выполнено")}</span>}
        {c.can_act && <Icon name="chevron" className={`w-3.5 h-3.5 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />}
      </button>
      {open && c.can_act && (
        <div className="pact-menu" role="menu">
          {done ? (
            <button type="button" role="menuitem" disabled={busy} onClick={() => run('reopen')}>{tr("↩︎ Вернуть в работу")}</button>
          ) : (
            <>
              <button type="button" role="menuitem" disabled={busy} onClick={() => run('done', { reply: true })}>
                ✅ {c.mine ? tr("Готово — ответить в чат") : tr("Принято — ответить в чат")}
              </button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => run('done', { reply: false })}>{tr("☑️ Отметить без ответа")}</button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => run('due', { due_at: shift(c.due_at, 1) })}>{tr("⏩ Перенести на день")}</button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => run('task')}>{tr("📋 Сделать задачей")}</button>
              <button type="button" role="menuitem" disabled={busy} onClick={() => run('dismiss')} className="opacity-75">{tr("✕ Это не договорённость")}</button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function shift(iso, days) {
  const base = iso && new Date(iso) > new Date() ? new Date(iso) : new Date()
  base.setDate(base.getDate() + days)
  if (!iso) base.setHours(18, 0, 0, 0)
  return base.toISOString()
}
