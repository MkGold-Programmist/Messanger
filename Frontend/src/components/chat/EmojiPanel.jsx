import { tr } from '../../lib/i18n.js'
import { useMemo, useRef, useState } from 'react'
import { ANIMATED_LIST, EMOJI_GROUPS, animatedFile, recentEmoji, rememberEmoji, searchEmoji } from '../../lib/emoji'
import AnimatedEmoji from '../ui/AnimatedEmoji'
import Icon from '../ui/Icon'

// Панель эмодзи: поиск по-русски, недавние, «живые» (анимированные) и категории.
const EmojiPanel = ({ onPick }) => {
  const [q, setQ] = useState('')
  const [recent, setRecent] = useState(recentEmoji)
  const [hover, setHover] = useState(null)
  const scroller = useRef(null)
  const refs = useRef({})

  const found = useMemo(() => (q.trim() ? searchEmoji(q) : null), [q])
  const sections = useMemo(
    () => [
      recent.length ? { id: 'recent', title: 'Недавние', icon: '🕘', items: recent.map((e) => ({ e })) } : null,
      { id: 'live', title: 'Живые — оживают в чате, если отправить одно', icon: '✨', items: ANIMATED_LIST.map((e) => ({ e })) },
      ...EMOJI_GROUPS,
    ].filter(Boolean),
    [recent],
  )

  const pick = (e) => {
    rememberEmoji(e)
    setRecent(recentEmoji())
    onPick(e)
  }

  const jump = (id) => {
    const el = refs.current[id]
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - 4, behavior: 'smooth' })
  }

  const cell = (it, i) => (
    <button
      key={`${it.e}${i}`}
      type="button"
      onClick={() => pick(it.e)}
      onMouseEnter={() => setHover(it.e)}
      onFocus={() => setHover(it.e)}
      className="relative h-10 rounded-lg hover:bg-hover text-[24px] leading-none cursor-pointer grid place-items-center active:scale-90 transition-transform"
      aria-label={it.k ? `${it.e} ${it.k.split(' ')[0]}` : it.e}
      title={it.k ? it.k.split(' ').slice(0, 2).join(', ') : undefined}
    >
      {it.e}
      {animatedFile(it.e) && <span className="absolute right-0.5 bottom-0.5 w-1.5 h-1.5 rounded-full bg-accent/70" aria-hidden="true" />}
    </button>
  )

  return (
    <div className="px-2 pt-2">
      <div className="flex items-center gap-2">
        <label className="flex-1 flex items-center gap-2 h-9 px-2.5 rounded-xl bg-raised border border-line focus-within:border-accent">
          <Icon name="search" className="w-4 h-4 text-faint shrink-0" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("Найти эмодзи: огонь, спасибо, кофе…")}
            className="flex-1 min-w-0 bg-transparent outline-none text-[14px]"
            aria-label={tr("Поиск эмодзи")}
          />
          {q && (
            <button type="button" onClick={() => setQ('')} className="text-faint hover:text-fg cursor-pointer" aria-label={tr("Очистить поиск")}>
              <Icon name="x" className="w-4 h-4" />
            </button>
          )}
        </label>
        {hover && animatedFile(hover) && (
          <span className="hidden sm:block shrink-0" aria-hidden="true">
            <AnimatedEmoji key={hover} emoji={hover} size={40} loops={1} />
          </span>
        )}
      </div>
      {!found && (
        <div className="flex gap-0.5 mt-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label={tr("Категории эмодзи")}>
          {sections.map((s) => (
            <button key={s.id} type="button" onClick={() => jump(s.id)} className="h-8 min-w-8 px-1 rounded-lg hover:bg-hover text-[18px] cursor-pointer shrink-0" title={s.title.split(' — ')[0]} aria-label={s.title.split(' — ')[0]}>
              {s.icon}
            </button>
          ))}
        </div>
      )}
      <div ref={scroller} className="relative mt-1 h-56 overflow-y-auto overscroll-contain pr-0.5">
        {found ? (
          found.length ? (
            <div className="grid grid-cols-8 gap-0.5">{found.map(cell)}</div>
          ) : (
            <p className="py-8 text-center text-[13px] text-muted">{tr("Ничего не нашлось. Попробуйте другое слово.")}</p>
          )
        ) : (
          sections.map((s) => (
            <section key={s.id} ref={(el) => (refs.current[s.id] = el)} aria-label={s.title}>
              <p className="sticky top-0 z-[1] bg-[var(--panel)]/95 backdrop-blur px-1 py-1 text-[11.5px] font-bold uppercase tracking-wide text-faint">{s.title}</p>
              <div className="grid grid-cols-8 gap-0.5 pb-1.5">{s.items.map(cell)}</div>
            </section>
          ))
        )}
      </div>
      <p className="px-1 pt-1 text-[10.5px] text-faint">{tr("Анимации: Google Noto Emoji, CC BY 4.0")}</p>
    </div>
  )
}

export default EmojiPanel
