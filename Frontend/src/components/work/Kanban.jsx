import { tr } from '../../lib/i18n.js'
import { useRef, useState } from 'react'

/**
 * Канбан с перетаскиванием карточек между колонками (мышь и тачпад).
 * columns: [{ id, title, color, items, meta }]
 * На телефоне колонки листаются горизонтально, статус меняется из карточки.
 */
const Kanban = ({ columns, renderCard, onMove, getId = (x) => x.id, empty = 'Пусто', colWidth = 'w-[290px]' }) => {
  const drag = useRef(null)
  const [over, setOver] = useState(null)
  const [dragId, setDragId] = useState(null)
  const [dragFrom, setDragFrom] = useState(null)

  return (
    <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden">
      <div className="h-full flex gap-3 px-4 sm:px-6 py-4 w-max">
        {columns.map((col) => (
          <section
            key={col.id}
            className={`kanban-col ${colWidth} shrink-0 h-full flex flex-col rounded-2xl bg-raised/70 border border-line transition`}
            data-over={over === col.id && dragFrom !== col.id}
            onDragOver={(e) => {
              if (!drag.current) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (over !== col.id) setOver(col.id)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setOver((o) => (o === col.id ? null : o))
            }}
            onDrop={(e) => {
              e.preventDefault()
              const d = drag.current
              drag.current = null
              setOver(null)
              setDragId(null)
              // Перемещаем после dragend: если удалить карточку посреди drop, браузер не закроет сессию перетаскивания.
              if (d && d.from !== col.id) setTimeout(() => onMove(d.item, d.from, col.id), 0)
            }}
            aria-label={col.title}
          >
            <header className="shrink-0 px-3 pt-3 pb-2">
              {col.steps ? (
                // Этапы воронки — шкала: сколько шагов пройдено до финального счёта.
                <div className="flex gap-1 mb-2.5" role="img" aria-label={tr("Этап {value0} из {value1}", { value0: col.step, value1: col.steps })}>
                  {Array.from({ length: col.steps }, (_, i) => (
                    <span key={i} className="h-1 flex-1 rounded-full" style={{ background: i < col.step ? col.color : 'var(--line)' }} />
                  ))}
                </div>
              ) : (
                <div className="h-1 rounded-full mb-2.5" style={{ background: col.color }} />
              )}
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-[14px] truncate flex-1">{col.title}</h3>
                <span className="text-[12px] font-bold text-muted bg-panel rounded-full px-2 py-0.5 border border-line tabular-nums">{col.items.length}</span>
              </div>
              {col.meta && <p className="font-display text-[17px] font-bold mt-0.5 tabular-nums">{col.meta}</p>}
            </header>
            <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-2">
              {col.items.length === 0 && <p className="text-[13px] text-faint text-center py-6">{empty}</p>}
              {col.items.map((item) => (
                <div
                  key={getId(item)}
                  draggable
                  onDragStart={(e) => {
                    drag.current = { item, from: col.id }
                    setDragId(getId(item))
                    setDragFrom(col.id)
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', String(getId(item)))
                  }}
                  onDragEnd={() => {
                    drag.current = null
                    setOver(null)
                    setDragId(null)
                    setDragFrom(null)
                  }}
                  className={`lift rounded-2xl ${dragId === getId(item) ? 'dragging' : ''}`}
                >
                  {renderCard(item, col)}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

export default Kanban
