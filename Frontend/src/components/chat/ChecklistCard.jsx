import { tr } from '../../lib/i18n.js'
import { useState } from 'react'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'
import { listTime } from '../../lib/format'

// Чек-лист в сообщении: прогресс, отметки «кто и когда», добавление пунктов.
const ChecklistCard = ({ list, title, mine, onToggle, onAdd }) => {
  const [busy, setBusy] = useState(null)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const pct = list.total ? Math.round((list.done / list.total) * 100) : 0
  const complete = list.total > 0 && list.done === list.total

  const toggle = async (id) => {
    if (!list.can_mark || busy) return
    setBusy(id)
    try {
      await onToggle(id)
    } finally {
      setBusy(null)
    }
  }

  const add = async (e) => {
    e.preventDefault()
    const t = text.trim()
    if (!t) return
    setBusy('add')
    try {
      await onAdd(t)
      setText('')
    } finally {
      setBusy(null)
    }
  }

  const sub = mine ? 'opacity-75' : 'text-muted'
  return (
    <div className="min-w-[250px] max-w-[340px]">
      <p className="font-semibold text-[15px] leading-snug flex items-center gap-1.5">
        <Icon name="check" className="w-4 h-4 shrink-0" strokeWidth={2.6} />
        <span className="min-w-0 break-words">{title}</span>
      </p>
      <div className="flex items-center gap-2 mt-1.5 mb-2">
        <span className={`flex-1 h-1.5 rounded-full overflow-hidden ${mine ? 'bg-white/20' : 'bg-line'}`}>
          <span
            className={`block h-full rounded-full transition-[width] duration-500 ${complete ? 'bg-emerald-500' : mine ? 'bg-white/80' : 'bg-accent'}`}
            style={{ width: `${pct}%` }}
          />
        </span>
        <span className={`text-[12px] font-semibold tabular-nums ${sub}`}>
          {complete ? tr("Готово") : tr("{value0} из {value1}", { value0: list.done, value1: list.total })}
        </span>
      </div>
      <ul className="space-y-0.5">
        {list.items.map((it) => (
          <li key={it.id}>
            <button
              type="button"
              disabled={!list.can_mark || busy === it.id}
              onClick={() => toggle(it.id)}
              aria-pressed={it.done}
              className={`w-full flex items-start gap-2.5 text-left rounded-lg px-1.5 py-1.5 -mx-1.5 transition ${list.can_mark ? `cursor-pointer ${mine ? 'hover:bg-white/10' : 'hover:bg-hover'}` : 'cursor-default'}`}
            >
              <span
                className={`mt-px w-[19px] h-[19px] shrink-0 rounded-md border-2 grid place-items-center transition ${
                  it.done ? (mine ? 'bg-white border-white text-accent' : 'bg-accent border-accent text-accent-fg') : mine ? 'border-white/60' : 'border-faint'
                } ${busy === it.id ? 'animate-pulse' : ''}`}
              >
                {it.done && <Icon name="check" className="w-3 h-3 check-pop" strokeWidth={3.4} />}
              </span>
              <span className="flex-1 min-w-0">
                <span className={`block text-[14px] leading-snug break-words ${it.done ? 'line-through opacity-60' : ''}`}>{it.text}</span>
                {(it.by || it.added_by) && (
                  <span className={`flex items-center gap-1 mt-0.5 text-[11.5px] ${sub}`}>
                    {it.by ? (
                      <>
                        <Avatar src={it.by.avatar} name={it.by.display_name} id={it.by.id} size={14} />
                        <span className="truncate">{it.by.display_name.split(' ')[0]}{it.at ? ` · ${listTime(it.at)}` : ''}</span>
                      </>
                    ) : (
                      <span className="truncate">{tr("добавил(а)")} {it.added_by.display_name.split(' ')[0]}</span>
                    )}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {list.can_add &&
        (adding ? (
          <form onSubmit={add} className="mt-1.5 flex items-center gap-1.5">
            <input
              autoFocus
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
              placeholder={tr("Новый пункт")}
              className={`flex-1 min-w-0 h-9 rounded-lg px-2.5 text-[14px] outline-none ${mine ? 'bg-white/15 placeholder:text-white/60' : 'bg-raised border border-line focus:border-accent'}`}
            />
            <button
              type="submit"
              disabled={!text.trim() || busy === 'add'}
              className={`h-9 w-9 shrink-0 rounded-lg grid place-items-center cursor-pointer disabled:opacity-50 ${mine ? 'bg-white/25' : 'bg-accent text-accent-fg'}`}
              aria-label={tr("Добавить пункт")}
            >
              <Icon name="plus" className="w-4 h-4" strokeWidth={2.6} />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className={`mt-1 inline-flex items-center gap-1.5 text-[13.5px] font-semibold rounded-lg px-1.5 py-1 -mx-1.5 cursor-pointer ${mine ? 'hover:bg-white/10' : 'text-accent-ink hover:bg-hover'}`}
          >
            <Icon name="plus" className="w-4 h-4" strokeWidth={2.4} /> {tr("Добавить пункт")}
          </button>
        ))}
      {!list.can_mark && <p className={`mt-1 text-[11.5px] ${sub}`}>{tr("Отмечать пункты может только автор")}</p>}
    </div>
  )
}

export default ChecklistCard
