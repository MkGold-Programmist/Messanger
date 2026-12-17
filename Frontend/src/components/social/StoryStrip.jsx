import { tr } from '../../lib/i18n.js'
// Истории в списке чатов — как в Telegram: ряд кружков сверху, «стопка» аватаров
// в шапке, когда ряд уехал за край, и кольцо вокруг аватара в личном чате.
import { useApp } from '../../context/AppContext'
import { openStories, openStoryComposer, useStories, useStoriesData } from '../../lib/stories'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'
import HScroll from '../ui/HScroll'
import Ring from './StoryRing'

const SIZE = 58

const Chip = ({ group, label, mine, delay, onAdd }) => {
  const has = group?.stories.length > 0
  const unseen = group?.unseen > 0
  const a = group?.author
  return (
    <div className="row-in relative shrink-0 w-[68px] flex flex-col items-center gap-1" style={{ animationDelay: `${delay}ms` }}>
      <button
        type="button"
        onClick={(e) => (has ? openStories(a.id, e.currentTarget) : onAdd())}
        className="story-hit relative grid place-items-center rounded-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent"
        style={{ width: SIZE, height: SIZE }}
        aria-label={has ? tr("Истории: {value0}{value1}", { value0: a?.display_name, value1: unseen ? `, новых ${group.unseen}` : '' }) : tr("Добавить историю")}
      >
        {has ? <Ring stories={group.stories} size={SIZE} mine={mine} /> : <span className="absolute inset-0 rounded-full border-2 border-dashed border-faint opacity-70" />}
        <span className="story-face block rounded-full overflow-hidden">
          <Avatar src={a?.avatar} name={a?.display_name} id={a?.id} size={SIZE - 9} />
        </span>
        {group?.important && unseen && <span className="absolute -top-0.5 -right-0.5 text-[13px] drop-shadow animate-badge" aria-hidden="true">📣</span>}
      </button>
      {mine && (
        <button
          type="button"
          onClick={onAdd}
          className="absolute left-[calc(50%+10px)] top-[38px] w-5 h-5 rounded-full bg-accent text-accent-fg grid place-items-center ring-[2.5px] ring-[var(--panel)] cursor-pointer hover:scale-110 active:scale-95 transition-transform"
          aria-label={tr("Новая история")}
          title={tr("Новая история")}
        >
          <Icon name="plus" className="w-3 h-3" strokeWidth={3.2} />
        </button>
      )}
      <span className={`max-w-full truncate text-[11.5px] leading-tight ${unseen ? 'font-bold text-fg' : 'text-muted font-medium'}`}>{label}</span>
    </div>
  )
}

// Ряд над списком чатов. Пока историй ни у кого нет — не занимает места.
export const ChatStories = () => {
  const { user } = useApp()
  const data = useStories()
  if (!data || (!data.mine && !data.groups.length)) return null
  return (
    <section className="chat-stories pb-1.5 mb-1 border-b border-line/70" aria-label={tr("Истории")}>
      <HScroll innerClassName="flex gap-0.5 px-1 pt-1" label={tr("Истории")}>
        <Chip group={data.mine || { author: user, stories: [], unseen: 0 }} label={data.mine ? tr("Моя история") : tr("Добавить")} mine delay={0} onAdd={openStoryComposer} />
        {data.groups.map((g, i) => (
          <Chip key={g.author.id} group={g} label={g.author.display_name.split(' ')[0]} delay={Math.min(i + 1, 10) * 30} />
        ))}
      </HScroll>
    </section>
  )
}

// «Стопка» из трёх аватаров в шапке — когда ряд историй прокручен за край.
export const StoryStack = ({ show }) => {
  const data = useStoriesData()
  const groups = data?.groups || []
  if (!groups.length) return null
  const top = groups.slice(0, 3)
  return (
    <button
      type="button"
      onClick={(e) => openStories(top[0].author.id, e.currentTarget)}
      className={`story-stack shrink-0 h-9 pl-1 pr-2.5 rounded-full inline-flex items-center gap-1.5 hover:bg-hover cursor-pointer ${show ? 'is-on' : ''}`}
      aria-label={tr("Истории{value0}", { value0: data.unseen ? `, новых ${data.unseen}` : '' })}
      tabIndex={show ? 0 : -1}
      aria-hidden={!show}
    >
      <span className="flex -space-x-2.5">
        {top.map((g) => (
          <span key={g.author.id} className={`rounded-full p-[2px] ${g.unseen ? 'story-stack-ring' : 'bg-line'}`}>
            <span className="block rounded-full ring-2 ring-[var(--panel)]">
              <Avatar src={g.author.avatar} name={g.author.display_name} id={g.author.id} size={24} />
            </span>
          </span>
        ))}
      </span>
      {data.unseen > 0 && <span className="text-[12px] font-bold text-accent-ink">{data.unseen}</span>}
    </button>
  )
}

// Кольцо историй вокруг аватара в строке личного чата; нажатие по аватару — смотреть.
export const StoryAvatarRing = ({ userId, size, children }) => {
  const data = useStoriesData()
  const g = userId && data ? (data.mine?.author.id === userId ? data.mine : data.groups.find((x) => x.author.id === userId)) : null
  if (!g?.stories.length) return children
  const ring = size + 8
  return (
    <span
      role="button"
      tabIndex={-1}
      aria-label={tr("Истории: {value0}", { value0: g.author.display_name })}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        openStories(userId, e.currentTarget)
      }}
      className="story-hit relative shrink-0 grid place-items-center rounded-full cursor-pointer"
      style={{ width: size, height: size }}
    >
      <span className="absolute grid place-items-center" style={{ width: ring, height: ring }}>
        <Ring stories={g.stories} size={ring} />
      </span>
      <span className="story-face story-face-sm block rounded-full">
        {children}
      </span>
    </span>
  )
}
