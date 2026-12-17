import { tr } from '../../lib/i18n.js'
// Истории компании: ряд кружков над лентой, просмотр на весь экран и редактор.
//
// Просмотр как в привычных мессенджерах: полоски прогресса, нажатие справа/слева —
// следующая/предыдущая история, удержание — пауза, свайп вниз — закрыть, свайп вбок —
// следующий автор (с поворотом «куба»). Реакции летят вверх, ответ уходит автору в личку.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { absoluteUrl, api } from '../../lib/api'
import { fetchFileBlob, uploadFile } from '../../lib/files'
import { plural } from '../../lib/format'
import {
  addMyStory,
  ago,
  closeStories,
  closeStoryComposer,
  BACKGROUNDS,
  BG_KEYS,
  compressImage,
  deleteStory,
  DURATIONS,
  leftLabel,
  markViewed,
  openStories,
  openStoryComposer,
  REACTIONS,
  reactStory,
  replyToStory,
  STORY_MS,
  textSize,
  useStories,
  useStoriesData,
  useStoryLayer,
  videoDuration,
} from '../../lib/stories'
import { refreshFeedUnread } from '../../lib/social'
import { useApp } from '../../context/AppContext'
import { Avatar, Spinner, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import HScroll from '../ui/HScroll'
import Ring from './StoryRing'
import { studioSnapshot } from '../../lib/studio'
import './socialPolish.css'

const MAX_VIDEO_S = 60

const RING = 66

const StoryChip = ({ group, label, onOpen, onAdd, mine = false, delay = 0 }) => {
  const has = group?.stories.length > 0
  const unseen = group && group.unseen > 0
  const a = group?.author
  return (
    <div className="story-chip row-in relative shrink-0 w-[76px] flex flex-col items-center gap-1.5" style={{ animationDelay: `${delay}ms` }}>
      <button
        type="button"
        onClick={(e) => (has ? onOpen(e.currentTarget) : onAdd())}
        className="story-hit relative grid place-items-center cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent"
        style={{ width: RING, height: RING }}
        aria-label={has ? tr("Истории: {value0}{value1}", { value0: a?.display_name, value1: unseen ? `, новых ${group.unseen}` : '' }) : tr("Добавить историю")}
      >
        {has && <Ring stories={group.stories} size={RING} mine={mine} />}
        {!has && <span className="absolute inset-0 rounded-full border-2 border-dashed border-faint opacity-70" />}
        <span className="story-face block rounded-full overflow-hidden">
          <Avatar src={a?.avatar} name={a?.display_name} id={a?.id} size={RING - 10} />
        </span>
        {group?.important && unseen && <span className="absolute -top-0.5 -right-0.5 text-[15px] drop-shadow animate-badge" aria-hidden="true">📣</span>}
      </button>
      {mine && (
        <button
          type="button"
          onClick={onAdd}
          className="story-plus absolute left-[calc(50%+11px)] top-[44px] w-[22px] h-[22px] rounded-full bg-accent text-accent-fg grid place-items-center ring-[3px] ring-[var(--panel)] cursor-pointer hover:scale-110 active:scale-95 transition-transform"
          aria-label={tr("Новая история")}
          title={tr("Новая история")}
        >
          <Icon name="plus" className="w-3.5 h-3.5" strokeWidth={3} />
        </button>
      )}
      <span className={`max-w-full truncate text-[12px] leading-tight ${unseen ? 'font-bold text-fg' : 'text-muted font-medium'}`}>{label}</span>
    </div>
  )
}

// ---------- ряд над лентой ----------
export const StoriesBar = ({ openAuthor, onOpened }) => {
  const { user } = useApp()
  const data = useStories()
  const [onlyNew,setOnlyNew] = useState(false)
  const open = (authorId, el) => openStories(authorId, el)
  const setComposer = () => openStoryComposer()

  // Ссылка из уведомления: /feed?story=<id автора | me>
  useEffect(() => {
    if (!openAuthor || !data) return
    openStories(openAuthor === 'me' ? user.id : openAuthor, null)
    onOpened?.()
  }, [openAuthor, data, onOpened, user.id])

  const first = user.display_name.split(' ')[0]
  return (
    <section className="stories-bar rounded-2xl bg-panel border border-line pt-3 pb-2.5 overflow-hidden" aria-label={tr("Истории компании")}>
      <div className="px-4 flex items-center gap-2 mb-2">
        <h2 className="font-bold text-[15px]">{tr("Истории")}</h2>
        {data?.unseen > 0 && <span className="h-5 px-1.5 rounded-full bg-accent text-accent-fg text-[11px] font-bold grid place-items-center animate-badge">{data.unseen} {tr("новых")}</span>}
        <button type="button" aria-pressed={onlyNew} onClick={()=>setOnlyNew(v=>!v)} className="cw-story-filter">{tr("Новые")}</button>
        <button type="button" onClick={() => setComposer(true)} className="ml-auto h-8 pl-2.5 pr-3 rounded-full text-[13px] font-semibold text-accent-ink hover:bg-accent-soft inline-flex items-center gap-1 cursor-pointer transition-colors">
          <Icon name="plus" className="w-4 h-4" strokeWidth={2.4} /> {tr("Добавить")}
        </button>
      </div>
      <HScroll innerClassName="flex gap-1 px-2.5 py-0.5" label={tr("Истории")}>
        <StoryChip group={data?.mine || { author: user, stories: [], unseen: 0 }} label={data?.mine ? tr('Мои') : first} mine onOpen={(el) => open(user.id, el)} onAdd={() => setComposer(true)} />
        {!data &&
          Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="shrink-0 w-[76px] flex flex-col items-center gap-1.5">
              <span className="rounded-full bg-hover animate-pulse" style={{ width: RING, height: RING }} />
              <span className="h-2.5 w-12 rounded-full bg-hover animate-pulse" />
            </div>
          ))}
        {data?.groups.filter(g=>!onlyNew||g.unseen>0).map((g, i) => (
          <StoryChip key={g.author.id} group={g} label={g.author.display_name.split(' ')[0]} delay={Math.min(i, 10) * 35} onOpen={(el) => open(g.author.id, el)} />
        ))}
        {onlyNew && data && !data.groups.some(g=>g.unseen>0) && <p className="self-center text-xs text-muted px-3">{tr("Все истории просмотрены")}</p>}
        {data && !onlyNew && !data.groups.length && !data.mine && (
          <button type="button" onClick={() => setComposer(true)} className="row-in shrink-0 self-center ml-1 mr-3 max-w-[300px] text-left rounded-2xl bg-hover/70 hover:bg-hover px-3.5 py-2.5 cursor-pointer transition-colors">
            <span className="block text-[13.5px] font-bold">{tr("Расскажите, что происходит ✨")}</span>
            <span className="block text-[12.5px] text-muted">{tr("Фото с мероприятия, новость отдела, итоги недели. Выберите срок публикации от 6 часов до недели.")}</span>
          </button>
        )}
      </HScroll>
    </section>
  )
}

// ---------- общий слой: просмотрщик и редактор, один на всё приложение ----------
export const StoryLayer = () => {
  const { viewer, composer } = useStoryLayer()
  const close = () => {
    closeStories()
    refreshFeedUnread() // и значок «Ленты» в меню
  }
  return (
    <>
      {viewer && <StoryViewer key={`${viewer.ids[viewer.gi]}`} ids={viewer.ids} startGi={viewer.gi} origin={viewer.origin} onClose={close} onCreate={openStoryComposer} />}
      {composer && <StoryComposer onClose={closeStoryComposer} />}
    </>
  )
}

// ---------- медиа истории ----------
const useMediaUrl = (file) => {
  const [blobUrl, setBlobUrl] = useState(null)
  const big = (file?.parts || 1) > 1
  useEffect(() => {
    if (!file || !big) return
    let url = null
    let alive = true
    fetchFileBlob(file)
      .then((b) => {
        if (!alive) return
        url = URL.createObjectURL(b)
        setBlobUrl(url)
      })
      .catch(() => {})
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [file, big])
  if (!file) return null
  return big ? blobUrl : absoluteUrl(file.url)
}

const TextCard = ({ text, bg, className = '' }) => (
  <div className={`story-text absolute inset-0 grid place-items-center px-7 ${className}`} style={{ background: BACKGROUNDS[bg] || BACKGROUNDS.ember }}>
    <span className="story-orb story-orb-a" aria-hidden="true" />
    <span className="story-orb story-orb-b" aria-hidden="true" />
    <p className="relative font-display font-bold text-white text-center whitespace-pre-wrap break-words leading-[1.18] tracking-[-0.01em] [text-shadow:0_2px_18px_rgba(0,0,0,0.22)]" style={{ fontSize: textSize(text) }}>
      {text}
    </p>
  </div>
)

// ---------- просмотр ----------
const agoText = (iso) => {
  const a = ago(iso)
  return a === 'только что' ? a : `${a} назад`
}

const firstUnseen = (g) => {
  if (!g) return 0
  const i = g.stories.findIndex((s) => !s.seen)
  return i < 0 ? 0 : i
}

const StoryViewer = ({ ids, startGi, origin, onClose, onCreate }) => {
  const { user, toast } = useApp()
  const data = useStoriesData()
  const byId = useMemo(() => {
    const m = {}
    if (data?.mine) m[data.mine.author.id] = data.mine
    data?.groups.forEach((g) => (m[g.author.id] = g))
    return m
  }, [data])

  const [pos, setPos] = useState(() => ({ gi: startGi, si: firstUnseen(byId[ids[startGi]]), anim: 'open' }))
  const group = byId[ids[pos.gi]]
  const si = group ? Math.min(pos.si, group.stories.length - 1) : 0
  const story = group?.stories[si]
  const isMine = group?.author.id === user.id

  const [holding, setHolding] = useState(false)
  const [userPaused, setUserPaused] = useState(false)
  const [typing, setTyping] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [menu, setMenu] = useState(false)
  const [hidden, setHidden] = useState(document.visibilityState !== 'visible')
  const [loadedId, setLoadedId] = useState(null) // id истории, чьё фото/видео уже загрузилось
  const [muted, setMuted] = useState(false)
  const [closing, setClosing] = useState(false)
  const [reply, setReply] = useState('')
  const replyLock = useRef(false)
  const reactionLock = useRef(false)
  const [bursts, setBursts] = useState([])
  const [now, setNow] = useState(0)
  const ready = story?.kind === 'text' || (story != null && loadedId === story.id)
  const paused = holding || userPaused || typing || sheet || menu || hidden || !ready || closing

  const barRef = useRef(null)
  const videoRef = useRef(null)
  const stageRef = useRef(null)
  const elapsed = useRef(0)

  const close = useCallback(() => {
    setClosing(true)
    setTimeout(onClose, 200)
  }, [onClose])

  // ---- переходы ----
  const goGroup = useCallback(
    (dir) => {
      let gi = pos.gi + dir
      while (gi >= 0 && gi < ids.length && !byId[ids[gi]]?.stories.length) gi += dir
      if (gi < 0 || gi >= ids.length) {
        if (dir > 0) close()
        return
      }
      setPos({ gi, si: dir > 0 ? firstUnseen(byId[ids[gi]]) : 0, anim: dir > 0 ? 'next' : 'prev' })
    },
    [pos.gi, ids, byId, close],
  )
  const next = useCallback(() => {
    if (group && si < group.stories.length - 1) setPos((p) => ({ ...p, si: si + 1, anim: null }))
    else goGroup(1)
  }, [group, si, goGroup])
  const prev = useCallback(() => {
    if (si > 0) setPos((p) => ({ ...p, si: si - 1, anim: null }))
    else if (pos.gi > 0) goGroup(-1)
    else {
      elapsed.current = 0
      if (videoRef.current) videoRef.current.currentTime = 0
    }
  }, [si, pos.gi, goGroup])

  // Автор удалил все истории, пока мы смотрим, — дальше.
  useEffect(() => {
    if (data && !group) goGroup(1)
  }, [data, group, goGroup])

  // ---- смена истории: сброс таймера, отметка о просмотре ----
  const storyId = story?.id
  useLayoutEffect(() => {
    elapsed.current = 0
    setNow(Date.now())
    setMenu(false)
    setSheet(false)
    if (barRef.current) barRef.current.style.transform = 'scaleX(0)'
  }, [storyId])
  useEffect(() => {
    if (story && ready) markViewed(story)
  }, [story, ready])

  // Следующее фото — заранее, чтобы листалось без белых вспышек.
  useEffect(() => {
    const n = group?.stories[si + 1] || byId[ids[pos.gi + 1]]?.stories[0]
    if (!studioSnapshot().performance && n?.kind === 'photo' && n.file && (n.file.parts || 1) <= 1) new Image().src = absoluteUrl(n.file.url)
  }, [group, si, byId, ids, pos.gi])

  // ---- таймер и полоска прогресса (без перерисовок React на каждом кадре) ----
  useEffect(() => {
    if (!story) return
    let raf = 0
    let last = performance.now()
    const v = videoRef.current
    if (v) {
      if (paused) v.pause()
      else v.play().catch(() => {
        // Браузер не дал включить звук без нажатия — играем без звука.
        v.muted = true
        setMuted(true)
        v.play().catch(() => {})
      })
    }
    const tick = (t) => {
      const dt = t - last
      last = t
      let p
      if (v && story.kind === 'video') {
        p = v.duration ? v.currentTime / v.duration : 0
      } else {
        if (!paused) elapsed.current += dt
        p = elapsed.current / STORY_MS
      }
      if (barRef.current) barRef.current.style.transform = `scaleX(${Math.min(1, p)})`
      if (p >= 1 && story.kind !== 'video') return next()
      raf = requestAnimationFrame(tick)
    }
    if (!paused) raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [story, paused, next])

  useEffect(() => {
    const onVis = () => setHidden(document.visibilityState !== 'visible')
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  // ---- клавиатура ----
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, textarea')) {
        if (e.key === 'Escape') e.target.blur()
        return
      }
      if (e.key === 'Escape') (sheet ? setSheet(false) : close())
      else if (e.key === 'ArrowRight') next()
      else if (e.key === 'ArrowLeft') prev()
      else if (e.key === ' ') {
        e.preventDefault()
        setUserPaused((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [next, prev, close, sheet])

  // ---- жесты: касание, удержание, свайпы ----
  const g = useRef(null)
  const onPointerDown = (e) => {
    if (e.button !== 0 || e.target.closest('button, input, a, textarea, [data-no-tap]')) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    g.current = { x: e.clientX, y: e.clientY, t: performance.now(), mode: null, hold: setTimeout(() => setHolding(true), 220) }
  }
  const onPointerMove = (e) => {
    const s = g.current
    if (!s) return
    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    if (!s.mode && Math.hypot(dx, dy) > 10) {
      s.mode = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 'down' : null) : 'side'
      clearTimeout(s.hold)
      if (s.mode) setHolding(true)
    }
    const el = stageRef.current
    if (!el) return
    if (s.mode === 'down') {
      el.style.transition = 'none'
      el.style.transform = `translateY(${Math.max(0, dy)}px) scale(${1 - Math.min(0.15, Math.max(0, dy) / 1600)})`
      el.parentElement.style.setProperty('--dim', String(Math.max(0.25, 1 - dy / 500)))
    } else if (s.mode === 'side') {
      el.style.transition = 'none'
      el.style.transform = `translateX(${dx * 0.35}px) rotateY(${dx / -18}deg)`
    }
  }
  const onPointerUp = (e) => {
    const s = g.current
    g.current = null
    if (!s) return
    clearTimeout(s.hold)
    const el = stageRef.current
    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    const reset = () => {
      if (!el) return
      el.style.transition = ''
      el.style.transform = ''
      el.parentElement.style.removeProperty('--dim')
    }
    if (s.mode === 'down') {
      if (dy > 110) return close()
      reset()
      setHolding(false)
      return
    }
    if (s.mode === 'side') {
      reset()
      setHolding(false)
      if (Math.abs(dx) > 60) goGroup(dx < 0 ? 1 : -1)
      return
    }
    const wasHold = holding || performance.now() - s.t > 220
    setHolding(false)
    if (wasHold) return
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX - r.left < r.width * 0.3) prev()
    else next()
  }
  const onPointerCancel = () => {
    if (g.current) clearTimeout(g.current.hold)
    g.current = null
    setHolding(false)
    const el = stageRef.current
    if (el) {
      el.style.transition = ''
      el.style.transform = ''
      el.parentElement?.style.removeProperty('--dim')
    }
  }

  // ---- реакции и ответ ----
  const burstSeq = useRef(0)
  const react = async (emoji) => {
    if (reactionLock.current) return
    reactionLock.current = true
    const k = ++burstSeq.current
    setBursts((b) => [...b, { k, emoji, on: story.reaction !== emoji }])
    setTimeout(() => setBursts((b) => b.filter((x) => x.k !== k)), 1300)
    try {
      await reactStory(story, emoji)
    } catch (e) {
      toast(e.message, 'error')
    } finally { reactionLock.current = false }
  }
  const sendReply = async () => {
    const text = reply.trim()
    if (!text || replyLock.current) return
    replyLock.current = true
    setReply('')
    document.activeElement?.blur?.()
    try {
      await replyToStory(story, group.author, text)
      toast(tr("Ответ отправлен в личные сообщения · {value0}", { value0: group.author.display_name }))
    } catch (e) {
      setReply(current=>current || text)
      toast(e.message, 'error')
    } finally { replyLock.current = false }
  }
  const remove = async () => {
    setMenu(false)
    if (!window.confirm(tr("Удалить историю? Её больше никто не увидит."))) return
    try {
      await deleteStory(story)
      toast(tr("История удалена"))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  // Открытие «из кружка»: карточка вырастает из аватара, на который нажали.
  const openStyle = useMemo(() => {
    if (!origin) return undefined
    const h = Math.min(window.innerHeight * 0.92, 880)
    const w = window.innerWidth < 640 ? window.innerWidth : (h * 9) / 16
    return { '--ox': `${origin.x - window.innerWidth / 2}px`, '--oy': `${origin.y - window.innerHeight / 2}px`, '--os': String(Math.max(0.08, origin.w / w)) }
  }, [origin])

  if (!group || !story) return null
  const author = group.author
  const stats = story.stats

  return createPortal(
    <div className={`story-viewer fixed inset-0 z-[90] ${closing ? 'is-closing' : ''}`} role="dialog" aria-modal="true" aria-label={tr("История: {value0}", { value0: author.display_name })}>
      <div className="story-dim absolute inset-0" onClick={close} />
      {/* Размытая копия фото — живой фон вокруг карточки на компьютере */}
      {story.kind === 'photo' && <StoryBackdrop file={story.file} />}
      {story.kind === 'text' && <div className="story-backdrop absolute inset-0 opacity-50" style={{ background: BACKGROUNDS[story.bg] || BACKGROUNDS.ember }} />}

      <button type="button" onClick={close} className="hidden sm:grid absolute top-4 right-4 z-10 w-11 h-11 rounded-full place-items-center text-white/80 hover:text-white hover:bg-white/10 cursor-pointer" aria-label={tr("Закрыть")}>
        <Icon name="x" className="w-6 h-6" />
      </button>
      {pos.gi > 0 && (
        <button type="button" onClick={() => goGroup(-1)} className="story-nav hidden sm:grid left-[max(16px,calc(50%-min(46dvh,440px)*9/16-72px))]" aria-label={tr("Предыдущий автор")}>
          <Icon name="back" className="w-6 h-6" />
        </button>
      )}
      {pos.gi < ids.length - 1 && (
        <button type="button" onClick={() => goGroup(1)} className="story-nav hidden sm:grid right-[max(16px,calc(50%-min(46dvh,440px)*9/16-72px))]" aria-label={tr("Следующий автор")}>
          <Icon name="chevron" className="w-6 h-6" />
        </button>
      )}

      <div className="story-persp absolute inset-0 grid place-items-center pointer-events-none">
        <div
          key={author.id}
          ref={stageRef}
          style={pos.anim === 'open' ? openStyle : undefined}
          className={`story-stage pointer-events-auto relative overflow-clip bg-black text-white select-none touch-none ${pos.anim ? `story-${pos.anim}` : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onContextMenu={(e) => e.preventDefault()}
        >
          {/* ---- содержимое ---- */}
          <div key={story.id} className="absolute inset-0 story-swap">
            {story.kind === 'text' && <TextCard text={story.text} bg={story.bg} />}
            {story.kind === 'photo' && <StoryPhoto file={story.file} onReady={() => setLoadedId(story.id)} />}
            {story.kind === 'video' && <StoryVideo file={story.file} videoRef={videoRef} muted={muted} onReady={() => setLoadedId(story.id)} onEnded={next} />}
            {story.kind !== 'text' && story.text && (
              <div className="absolute inset-x-0 bottom-0 pt-24 pb-[calc(var(--story-foot)+14px)] px-5 bg-gradient-to-t from-black/75 via-black/35 to-transparent">
                <p className="text-[15.5px] leading-snug whitespace-pre-wrap break-words [text-shadow:0_1px_8px_rgba(0,0,0,0.5)]">{story.text}</p>
              </div>
            )}
            {!ready && (
              <div className="absolute inset-0 grid place-items-center">
                <Spinner className="w-9 h-9 !border-white !border-t-transparent" />
              </div>
            )}
          </div>

          {/* ---- шапка: полоски, автор, кнопки ---- */}
          <div className={`story-chrome absolute inset-x-0 top-0 pt-[max(10px,env(safe-area-inset-top))] px-3 pb-10 bg-gradient-to-b from-black/55 to-transparent ${holding ? 'is-hidden' : ''}`}>
            <div className="flex gap-1" aria-hidden="true">
              {group.stories.map((s, i) => (
                <span key={s.id} className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden">
                  <span ref={i === si ? barRef : undefined} className="block h-full bg-white rounded-full origin-left" style={{ transform: `scaleX(${i < si ? 1 : 0})` }} />
                </span>
              ))}
            </div>
            <div className="mt-2.5 flex items-center gap-2.5">
              <span className="flex items-center gap-2.5 min-w-0">
                <Avatar src={author.avatar} name={author.display_name} id={author.id} size={36} />
                <span className="min-w-0">
                  <span className="block font-bold text-[14.5px] leading-tight truncate [text-shadow:0_1px_6px_rgba(0,0,0,0.35)]">{isMine ? tr("Моя история") : author.display_name}</span>
                  <span className="block text-[12px] text-white/75 leading-tight">
                    {ago(story.created_at, now || undefined)}
                    {story.important && <span className="ml-1.5 px-1.5 py-px rounded-full bg-white/20 font-bold text-[10.5px] uppercase tracking-wide">{tr("Важное")}</span>}
                  </span>
                </span>
              </span>
              <span className="ml-auto flex items-center">
                {story.kind === 'video' && (
                  <button type="button" onClick={() => setMuted((m) => !m)} className="story-icon grid place-items-center" aria-label={muted ? tr("Включить звук") : tr("Выключить звук")}>
                    <Icon name={muted ? 'volumeOff' : 'volume'} className="w-[22px] h-[22px]" />
                  </button>
                )}
                <button type="button" onClick={() => setUserPaused((v) => !v)} className="story-icon grid place-items-center" aria-label={userPaused ? tr("Продолжить") : tr("Пауза")}>
                  <Icon name={userPaused ? 'play' : 'pause'} className="w-[22px] h-[22px]" />
                </button>
                {story.can_delete && (
                  <span className="relative">
                    <button type="button" onClick={() => setMenu((v) => !v)} className="story-icon grid place-items-center" aria-label={tr("Ещё")} aria-expanded={menu}>
                      <Icon name="more" className="w-[22px] h-[22px]" />
                    </button>
                    {menu && (
                      <div className="absolute right-0 top-11 z-20 w-56 py-1.5 rounded-2xl bg-[#1c1c1f]/95 border border-white/10 shadow-2xl backdrop-blur-xl animate-pop" data-no-tap>
                        <p className="px-3.5 py-1.5 text-[12px] text-white/55">{leftLabel(story.expires_at, now || undefined)}</p>
                        <button type="button" onClick={remove} className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[14px] text-[#ff6b74] hover:bg-white/8 cursor-pointer">
                          <Icon name="trash" className="w-[18px] h-[18px]" /> {tr("Удалить историю")}
                        </button>
                      </div>
                    )}
                  </span>
                )}
                <button type="button" onClick={close} className="story-icon grid place-items-center sm:hidden" aria-label={tr("Закрыть")}>
                  <Icon name="x" className="w-6 h-6" />
                </button>
              </span>
            </div>
          </div>

          {userPaused && !holding && (
            <div className="absolute inset-0 grid place-items-center pointer-events-none">
              <span className="w-16 h-16 rounded-full bg-black/40 backdrop-blur grid place-items-center animate-pop">
                <Icon name="play" className="w-8 h-8" />
              </span>
            </div>
          )}

          {/* ---- реакции: большой смайл в центре + искры ---- */}
          {bursts.map((b) => (
            <div key={b.k} className="absolute inset-0 pointer-events-none" aria-hidden="true">
              {b.on && <span className="story-big-emoji absolute left-1/2 top-[42%] text-[96px]">{b.emoji}</span>}
              {b.on &&
                Array.from({ length: 9 }, (_, i) => (
                  <span key={i} className="story-spark absolute bottom-[86px] text-[26px]" style={{ left: `${12 + i * 9.5}%`, '--dx': `${(i - 4) * 10}px`, '--rot': `${(i - 4) * 14}deg`, animationDelay: `${(i % 3) * 70}ms` }}>
                    {b.emoji}
                  </span>
                ))}
            </div>
          ))}

          {/* ---- низ: ответ и реакции / статистика для автора ---- */}
          <div className={`story-foot story-chrome absolute inset-x-0 bottom-0 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 ${holding ? 'is-hidden' : ''}`} data-no-tap>
            {isMine || stats ? (
              <div className="flex items-center gap-2">
              <button type="button" onClick={() => setSheet(true)} className="flex-1 min-w-0 flex items-center gap-2 h-11 px-3.5 rounded-full bg-white/12 hover:bg-white/18 backdrop-blur-md cursor-pointer transition-colors">
                <Icon name="eye" className="w-5 h-5" />
                <span className="font-semibold text-[14px]">
                  {stats?.views || 0} {plural(stats?.views || 0, 'просмотр', 'просмотра', 'просмотров')}
                </span>
                <span className="ml-auto flex items-center gap-1.5 text-[14px]">
                  {Object.entries(stats?.reactions || {})
                    .slice(0, 4)
                    .map(([e, c]) => (
                      <span key={e} className="inline-flex items-center gap-0.5">
                        {e}
                        <b className="text-[12px] font-semibold text-white/80">{c}</b>
                      </span>
                    ))}
                  <Icon name="chevron" className="w-4 h-4 -rotate-90 text-white/70" />
                </span>
              </button>
              {isMine && (
                <button type="button" onClick={() => (close(), onCreate())} className="w-11 h-11 shrink-0 rounded-full bg-white/12 hover:bg-white/20 backdrop-blur-md grid place-items-center cursor-pointer transition-colors" aria-label={tr("Ещё одна история")} title={tr("Ещё одна история")}>
                  <Icon name="plus" className="w-5 h-5" strokeWidth={2.4} />
                </button>
              )}
              </div>
            ) : null}
            {!isMine && (
              <div className={stats ? 'mt-2' : ''}>
                <div className={`flex justify-between gap-1 mb-2 transition-all duration-200 ${typing ? 'opacity-0 h-0 mb-0 overflow-hidden' : ''}`}>
                  {REACTIONS.map((e) => (
                    <button
                      key={e}
                      type="button"
                      onClick={() => react(e)}
                      className={`story-react w-10 h-10 rounded-full grid place-items-center text-[24px] cursor-pointer ${story.reaction === e ? 'is-on' : ''}`}
                      aria-label={tr("Реакция {value0}", { value0: e })}
                      aria-pressed={story.reaction === e}
                    >
                      {e}
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    sendReply()
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    onFocus={() => setTyping(true)}
                    onBlur={() => setTyping(false)}
                    maxLength={1000}
                    placeholder={tr("Ответить на историю…")}
                    aria-label={tr("Ответ на историю")}
                    className="flex-1 min-w-0 h-11 px-4 rounded-full bg-white/10 border border-white/25 placeholder:text-white/60 text-[15px] outline-none focus:border-white/60 focus:bg-white/15 backdrop-blur-md transition-colors"
                  />
                  {reply.trim() && (
                    <button
                      type="submit"
                      // Фокус остаётся в поле: иначе при нажатии над полем снова появляется ряд реакций и палец попадает в него.
                      onPointerDown={(e) => e.preventDefault()}
                      onMouseDown={(e) => e.preventDefault()}
                      className="w-11 h-11 shrink-0 rounded-full bg-accent text-accent-fg grid place-items-center cursor-pointer animate-pop"
                      aria-label={tr("Отправить ответ")}
                    >
                      <Icon name="send" className="w-5 h-5" />
                    </button>
                  )}
                </form>
              </div>
            )}
          </div>

          {sheet && <ViewersSheet story={story} onClose={() => setSheet(false)} />}
        </div>
      </div>

    </div>,
    document.body,
  )
}

const StoryBackdrop = ({ file }) => {
  const url = useMediaUrl(file)
  return url ? <img src={url} alt="" aria-hidden="true" className="story-backdrop absolute inset-0 w-full h-full object-cover" draggable={false} /> : null
}

const StoryPhoto = ({ file, onReady }) => {
  const url = useMediaUrl(file)
  if (!url) return null
  return (
    <>
      <img src={url} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl brightness-[0.55]" draggable={false} />
      <img src={url} alt="" className="absolute inset-0 w-full h-full object-contain" draggable={false} onLoad={onReady} onError={onReady} ref={(el) => el?.complete && el.naturalWidth && onReady()} />
    </>
  )
}

const StoryVideo = ({ file, videoRef, muted, onReady, onEnded }) => {
  const url = useMediaUrl(file)
  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted
  }, [muted, videoRef])
  if (!url) return null
  return <video ref={videoRef} src={url} className="absolute inset-0 w-full h-full object-contain bg-black" playsInline preload="auto" muted={muted} onCanPlay={onReady} onEnded={onEnded} onError={onReady} />
}

// ---------- кто посмотрел (видит автор) ----------
const ViewersSheet = ({ story, onClose }) => {
  const [list, setList] = useState(null)
  useEffect(() => {
    api
      .get(`/api/stories/${story.id}/viewers`)
      .then(setList)
      .catch(() => setList({ views: 0, items: [] }))
  }, [story.id])
  return (
    <div className="absolute inset-0 z-30 flex flex-col justify-end" data-no-tap>
      <div className="absolute inset-0 bg-black/45 animate-fade" onClick={onClose} />
      <div className="relative max-h-[70%] flex flex-col rounded-t-[26px] bg-[#161618]/95 border-t border-white/10 backdrop-blur-2xl animate-sheet pb-[max(10px,env(safe-area-inset-bottom))]">
        <div className="mx-auto mt-2 w-10 h-1 rounded-full bg-white/25" />
        <div className="flex items-center gap-2 px-5 pt-3 pb-2">
          <Icon name="eye" className="w-5 h-5 text-white/70" />
          <h3 className="font-bold text-[16px]">{list ? `${list.views} ${plural(list.views, 'просмотр', 'просмотра', 'просмотров')}` : tr("Просмотры")}</h3>
          <button type="button" onClick={onClose} className="ml-auto story-icon grid place-items-center" aria-label={tr("Закрыть")}>
            <Icon name="x" className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-2 pb-2">
          {!list ? (
            <div className="py-8 grid place-items-center"><Spinner className="w-7 h-7 !border-white !border-t-transparent" /></div>
          ) : !list.items.length ? (
            <p className="px-3 py-8 text-center text-white/60 text-[14px]">{tr("Пока никто не посмотрел. Коллеги увидят историю в ленте.")}</p>
          ) : (
            list.items.map((v, i) => (
              <div key={v.user.id} className="row-in flex items-center gap-3 px-3 py-2 rounded-2xl hover:bg-white/5" style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
                <Avatar src={v.user.avatar} name={v.user.display_name} id={v.user.id} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-[14.5px] truncate">{v.user.display_name}</span>
                  <span className="block text-[12px] text-white/50">{agoText(v.viewed_at)}</span>
                </span>
                {v.reaction && <span className="text-[24px] animate-badge">{v.reaction}</span>}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

// ---------- редактор ----------
export const StoryComposer = ({ onClose }) => {
  const { user, isAdmin, toast } = useApp()
  const [mode, setMode] = useState('text')
  const [text, setText] = useState('')
  const [bg, setBg] = useState(BG_KEYS[0])
  const [media, setMedia] = useState(null) // { file, url }
  const [caption, setCaption] = useState('')
  const [hours, setHours] = useState(24)
  const [important, setImportant] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [drag, setDrag] = useState(false)
  const [closing, setClosing] = useState(false)
  const pick = useRef(null)
  const area = useRef(null)
  const file = media?.file
  const preview = media?.url
  const urlRef = useRef(null)
  const setFile = useCallback((f) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = f ? URL.createObjectURL(f) : null
    setMedia(f ? { file: f, url: urlRef.current } : null)
  }, [])
  useEffect(() => () => urlRef.current && URL.revokeObjectURL(urlRef.current), [])

  const close = useCallback(() => {
    if (busy) return
    if ((text.trim() || media || caption.trim()) && !window.confirm(tr("Закрыть редактор без публикации?"))) return
    setClosing(true)
    setTimeout(onClose, 180)
  }, [busy, onClose, text, media, caption])

  const take = useCallback(
    async (f) => {
      if (!f) return
      if (f.type.startsWith('video/')) {
        if (f.size > 50 * 1024 * 1024) return toast(tr("Видео больше 50 МБ"), 'error')
        const d = await videoDuration(f)
        if (!Number.isFinite(d) || d <= 0) return toast(tr("Не удалось прочитать видео"), 'error')
        if (d > MAX_VIDEO_S + 0.5) return toast(tr("Видео длиннее {value0} секунд — обрежьте его", { value0: MAX_VIDEO_S }), 'error')
      } else if (!f.type.startsWith('image/') || f.type === 'image/svg+xml') {
        return toast(tr("Нужна картинка или видео"), 'error')
      }
      setFile(f)
      setMode('media')
    },
    [toast, setFile],
  )

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && close()
    // Вставка картинки из буфера (Ctrl+V) — сразу в историю.
    const onPaste = (e) => {
      const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/') || x.type.startsWith('video/'))
      if (f) {
        e.preventDefault()
        take(f)
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
    }
  }, [close, take])

  // Текст растёт по мере набора — поле всегда по центру карточки.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [text, mode])

  const isVideo = file?.type.startsWith('video/')
  const ok = mode === 'text' ? text.trim().length > 0 : !!file

  const publish = async () => {
    if (!ok || busy) return
    setBusy(true)
    setProgress(0.04)
    try {
      let body
      if (mode === 'text') body = { kind: 'text', text: text.trim(), bg }
      else {
        const prepared = isVideo ? file : await compressImage(file)
        const up = await uploadFile(prepared, (p) => setProgress(0.05 + p * 0.85))
        body = { kind: isVideo ? 'video' : 'photo', file_id: up.id, text: caption.trim() || null }
      }
      const story = await api.post('/api/stories', { ...body, hours, important: isAdmin && important })
      setProgress(1)
      addMyStory(story, user)
      toast(important ? tr("Важная история опубликована — все получат уведомление") : tr("История опубликована ✨"))
      setBusy(false)
      setClosing(true)
      setTimeout(onClose, 180)
    } catch (e) {
      toast(e.message, 'error')
      setBusy(false)
      setProgress(0)
    }
  }

  return createPortal(
    <div className={`story-compose fixed inset-0 z-[95] flex items-stretch sm:items-center justify-center ${closing ? 'is-closing' : ''}`} role="dialog" aria-modal="true" aria-label={tr("Новая история")}>
      <div className="story-dim absolute inset-0" onClick={close} />
      <div className="story-compose-box relative w-full sm:w-auto h-full sm:h-auto flex flex-col sm:flex-row gap-0 sm:gap-6 sm:p-6 sm:rounded-[32px] text-white">
        {/* ---- карточка-превью ---- */}
        <div
          className={`story-card relative overflow-clip bg-[#111] flex-1 sm:flex-none ${drag ? 'is-drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            take(e.dataTransfer.files?.[0])
          }}
        >
          {mode === 'text' ? (
            <div className="absolute inset-0 grid place-items-center px-6 transition-[background] duration-500" style={{ background: BACKGROUNDS[bg] }}>
              <span className="story-orb story-orb-a" aria-hidden="true" />
              <span className="story-orb story-orb-b" aria-hidden="true" />
              <textarea
                ref={area}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={700}
                rows={1}
                autoFocus
                placeholder={tr("Что нового?")}
                aria-label={tr("Текст истории")}
                className="relative w-full max-h-full bg-transparent text-center font-display font-bold text-white placeholder:text-white/55 outline-none resize-none leading-[1.18] tracking-[-0.01em] [text-shadow:0_2px_18px_rgba(0,0,0,0.22)] overflow-hidden"
                style={{ fontSize: textSize(text || 'Что нового?') }}
              />
              <span className="absolute bottom-3 right-4 text-[11px] font-semibold text-white/55 tabular-nums">{text.length}/700</span>
            </div>
          ) : file ? (
            <>
              {isVideo ? (
                <video src={preview} className="absolute inset-0 w-full h-full object-contain bg-black" autoPlay muted loop playsInline />
              ) : (
                <>
                  <img src={preview} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl brightness-[0.55]" />
                  <img src={preview} alt="" className="absolute inset-0 w-full h-full object-contain animate-fade" />
                </>
              )}
              <button type="button" onClick={() => setFile(null)} className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/55 backdrop-blur grid place-items-center cursor-pointer hover:bg-black/70" aria-label={tr("Убрать файл")}>
                <Icon name="x" className="w-5 h-5" />
              </button>
              <div className="absolute inset-x-0 bottom-0 p-3 pt-16 bg-gradient-to-t from-black/70 to-transparent">
                <input
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  maxLength={700}
                  placeholder={tr("Подпись…")}
                  aria-label={tr("Подпись к истории")}
                  className="w-full h-11 px-4 rounded-full bg-white/12 border border-white/25 placeholder:text-white/60 text-[15px] outline-none focus:border-white/60 backdrop-blur-md"
                />
              </div>
            </>
          ) : (
            <button type="button" onClick={() => pick.current?.click()} className="absolute inset-0 flex flex-col items-center justify-center gap-3 cursor-pointer story-drop">
              <span className="w-20 h-20 rounded-[26px] bg-white/10 border border-white/15 grid place-items-center story-drop-icon">
                <Icon name="image" className="w-9 h-9" />
              </span>
              <span className="font-bold text-[17px]">{tr("Выберите фото или видео")}</span>
              <span className="text-white/55 text-[13px] text-center px-8">{tr("Перетащите файл сюда или вставьте из буфера (Ctrl+V). Видео — до")} {MAX_VIDEO_S} {tr("секунд.")}</span>
            </button>
          )}
          {busy && (
            <div className="absolute inset-x-0 top-0 h-1 bg-white/15">
              <div className="h-full bg-white transition-[width] duration-300" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
          <button type="button" onClick={close} className="sm:hidden absolute top-[max(12px,env(safe-area-inset-top))] left-3 w-10 h-10 rounded-full bg-black/40 backdrop-blur grid place-items-center cursor-pointer" aria-label={tr("Закрыть")}>
            <Icon name="x" className="w-5 h-5" />
          </button>
        </div>
        <input ref={pick} type="file" accept="image/*,video/*" hidden onChange={(e) => (take(e.target.files?.[0]), (e.target.value = ''))} />

        {/* ---- настройки ---- */}
        <div className="story-panel shrink-0 sm:w-[300px] flex flex-col gap-4 p-4 sm:p-0 pb-[max(16px,env(safe-area-inset-bottom))]">
          <div className="hidden sm:flex items-center justify-between">
            <h2 className="font-display font-bold text-[22px]">{tr("Новая история")}</h2>
            <button type="button" onClick={close} className="story-icon grid place-items-center -mr-2" aria-label={tr("Закрыть")}>
              <Icon name="x" className="w-6 h-6" />
            </button>
          </div>
          <div className="grid grid-cols-2 p-1 rounded-full bg-white/8 border border-white/10 relative">
            <span className={`absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-full bg-white transition-transform duration-300 ease-[cubic-bezier(0.3,1.3,0.5,1)] ${mode === 'media' ? 'translate-x-[calc(100%+0px)]' : 'translate-x-0'}`} style={{ left: 4 }} />
            {[
              ['text', 'Текст', 'edit'],
              ['media', 'Фото · видео', 'image'],
            ].map(([id, label, icon]) => (
              <button key={id} type="button" onClick={() => (id === 'media' && !file ? (setMode('media'), pick.current?.click()) : setMode(id))} className={`relative h-9 rounded-full text-[13.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${mode === id ? 'text-[#111]' : 'text-white/75 hover:text-white'}`}>
                <Icon name={icon} className="w-4 h-4" /> {label}
              </button>
            ))}
          </div>

          {mode === 'text' && (
            <div className="cw-story-presets"><p>{tr("Быстрый старт")}</p><div>{[['Новости отдела','Новости отдела\n\n'],['Благодарность','Спасибо коллегам!\n\n'],['Итоги недели','Итоги недели\n\n'],['Мероприятие','Приглашаем на мероприятие\n\n']].map(([label,value])=><button key={label} type="button" onClick={()=>{setText(t=>t.trim()?t:value);area.current?.focus()}}>{label}</button>)}</div></div>
          )}
          {mode === 'text' && (
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-white/50 mb-2">{tr("Фон")}</p>
              <div className="grid grid-cols-7 gap-2 max-w-[340px]">
                {BG_KEYS.map((k) => (
                  <button key={k} type="button" onClick={() => setBg(k)} className={`story-swatch w-full aspect-square rounded-full cursor-pointer ${bg === k ? 'is-on' : ''}`} style={{ background: BACKGROUNDS[k] }} aria-label={tr("Фон {value0}", { value0: k })} aria-pressed={bg === k} />
                ))}
              </div>
            </div>
          )}

          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-white/50 mb-2">{tr("Показывать")}</p>
            <div className="flex flex-wrap gap-1.5">
              {DURATIONS.map((d) => (
                <button key={d.h} type="button" onClick={() => setHours(d.h)} className={`h-8 px-3 rounded-full text-[13px] font-semibold cursor-pointer border transition-colors ${hours === d.h ? 'bg-white text-[#111] border-white' : 'border-white/20 text-white/80 hover:bg-white/10'}`}>
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {isAdmin && (
            <label className="flex items-start gap-3 rounded-2xl bg-white/6 border border-white/10 p-3 cursor-pointer">
              <span className="text-[22px] leading-none mt-0.5">📣</span>
              <span className="flex-1 min-w-0">
                <span className="block font-bold text-[14px]">{tr("Важная")}</span>
                <span className="block text-[12.5px] text-white/55">{tr("Первой в ряду у всех и с push-уведомлением")}</span>
              </span>
              <Toggle checked={important} onChange={setImportant} />
            </label>
          )}

          <button
            type="button"
            onClick={publish}
            disabled={!ok || busy}
            className="story-publish mt-auto h-12 rounded-full bg-accent text-accent-fg font-bold text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-default"
          >
            {busy ? <Spinner className="w-5 h-5 !border-white !border-t-transparent" /> : <Icon name="send" className="w-5 h-5" />}
            {busy ? (progress < 0.9 && mode === 'media' ? tr("Загрузка {value0}%", { value0: Math.round(progress * 100) }) : tr("Публикуем…")) : tr("Опубликовать")}
          </button>
          <p className="text-[12px] text-white/65 -mt-2 text-center">{tr("Видят все сотрудники ·")} {DURATIONS.find((d) => d.h === hours)?.label.toLowerCase()}</p>
        </div>
      </div>
    </div>,
    document.body,
  )
}
