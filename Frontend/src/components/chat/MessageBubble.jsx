import { motionLevel, replyOffset, REPLY_THRESHOLD } from '../../lib/motion.js'
import { tr } from '../../lib/i18n.js'
import { memo, useEffect, useRef, useState } from 'react'
import { absoluteUrl, api } from '../../lib/api'
import { fetchFileBlob, saveBlob } from '../../lib/files'
import { avatarColor, fileSize, plural, timeHM } from '../../lib/format'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'
import VisaCard from './VisaCard'
import RichText from './RichText'
import PollCard from './PollCard'
import ChecklistCard from './ChecklistCard'
import CommitmentChip from './CommitmentChip'
import AnimatedEmoji from '../ui/AnimatedEmoji'
import { animatedFile } from '../../lib/emojiAnimated'
import { VideoPlayer, VoicePlayer } from './MediaPlayer'
import { StickerView } from './Sticker'
import { ContactCard, LocationCard, RoundVideo } from './RichMedia'
import { getQuickReaction, jumboCount, parseLocation } from '../../lib/rich'
import { parseGif } from '../../lib/klipy'

const Countdown = ({ expiresAt }) => {
  const [left, setLeft] = useState(() => Math.max(0, Math.round((new Date(expiresAt) - Date.now()) / 1000)))
  useEffect(() => {
    const id = setInterval(() => setLeft(Math.max(0, Math.round((new Date(expiresAt) - Date.now()) / 1000))), 1000)
    return () => clearInterval(id)
  }, [expiresAt])
  const label = left >= 86400 ? `${Math.ceil(left / 86400)}д` : left >= 3600 ? `${Math.ceil(left / 3600)}ч` : left >= 60 ? `${Math.ceil(left / 60)}м` : `${left}с`
  return (
    <span className="inline-flex items-center gap-0.5" title={tr("Сообщение исчезнет")}>
      <Icon name="timer" className="w-3 h-3" />
      {label}
    </span>
  )
}

const Progress = ({ value, mine }) => (
  <span className={`block h-1 mt-1.5 rounded-full overflow-hidden ${mine ? 'bg-white/30' : 'bg-line'}`}>
    <span className={`block h-full transition-[width] ${mine ? 'bg-white' : 'bg-accent'}`} style={{ width: `${Math.round(value * 100)}%` }} />
  </span>
)

// Большой файл собирается в браузере из частей; для картинок — автоматически.
const BigFile = ({ file, mine }) => {
  const [state, setState] = useState({ url: null, progress: 0, busy: false, error: null })
  const isImage = file.mime?.startsWith('image/')
  const isMedia = file.mime?.startsWith('video/') || file.mime?.startsWith('audio/')

  const load = async (thenSave = false) => {
    if (state.busy) return
    setState((st) => ({ ...st, busy: true, error: null }))
    try {
      const blob = await fetchFileBlob(file, (p) => setState((st) => ({ ...st, progress: p })))
      if (thenSave) {
        saveBlob(blob, file.name)
        setState((st) => ({ ...st, busy: false, progress: 0 }))
      } else {
        setState({ url: URL.createObjectURL(blob), progress: 1, busy: false, error: null })
      }
    } catch (e) {
      setState((st) => ({ ...st, busy: false, error: e.message }))
    }
  }

  useEffect(() => {
    if (isImage) load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id])
  useEffect(() => () => state.url && URL.revokeObjectURL(state.url), [state.url])

  if (state.url && isImage)
    return <img src={state.url} alt={file.name} className="block -mx-1.5 -mt-1 mb-1 rounded-xl max-h-80 w-[calc(100%+12px)] object-cover" />
  if (state.url && file.mime?.startsWith('video/')) return <VideoPlayer src={state.url} />
  if (state.url && file.mime?.startsWith('audio/')) return <VoicePlayer src={state.url} name={file.name} mine={mine} />

  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); load(!isMedia && !isImage) }} className="w-full flex items-center gap-3 py-1 pr-2 mb-1 text-left cursor-pointer group">
      <span className={`w-11 h-11 rounded-full grid place-items-center shrink-0 ${mine ? 'bg-white text-accent-ink' : 'bg-accent text-accent-fg'}`}>
        {state.busy ? <span className="w-5 h-5 rounded-full border-2 border-current border-t-transparent animate-spin" /> : <Icon name={isMedia ? 'play' : 'download'} className="w-5 h-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-[14px] truncate max-w-[220px]">{file.name}</span>
        <span className="block text-xs opacity-70">
          {state.error || (state.busy ? tr("Скачивание… {value0}%", { value0: Math.round(state.progress * 100) }) : `${fileSize(file.size)}${isMedia ? ' · нажмите, чтобы открыть' : ''}`)}
        </span>
        {state.busy && <Progress value={state.progress} mine={mine} />}
      </span>
    </button>
  )
}

const FileBlock = ({ file, mine, progress }) => {
  if (progress !== undefined && progress < 1) {
    return (
      <div className="flex items-center gap-3 py-1 pr-2 mb-1">
        <span className={`w-11 h-11 rounded-full grid place-items-center shrink-0 ${mine ? 'bg-white text-accent-ink' : 'bg-accent text-accent-fg'}`}>
          <span className="w-5 h-5 rounded-full border-2 border-current border-t-transparent animate-spin" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-[14px] truncate max-w-[220px]">{file.name}</span>
          <span className="block text-xs opacity-70">{tr("Загрузка…")} {Math.round(progress * 100)}{tr("% из")} {fileSize(file.size)}</span>
          <Progress value={progress} mine={mine} />
        </span>
      </div>
    )
  }
  if ((file.parts || 1) > 1) return <BigFile file={file} mine={mine} />
  const url = absoluteUrl(file.url)
  if (file.mime?.startsWith('audio/') && file.url) return <VoicePlayer src={url} name={file.name} mine={mine} />
  if (file.mime?.startsWith('video/') && file.url) return <VideoPlayer src={url} />
  if (file.mime?.startsWith('image/')) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="block -mx-1.5 -mt-1 mb-1 overflow-hidden rounded-xl bg-black/5">
        <img src={url} alt={file.name} loading="lazy" className="max-h-80 w-full object-cover" draggable={false} />
      </a>
    )
  }
  return (
    <a
      href={`${url}&download=1`}
      className={`flex items-center gap-3 py-1 pr-2 mb-1 rounded-xl group`}
      rel="noopener noreferrer"
    >
      <span className={`w-11 h-11 rounded-full grid place-items-center shrink-0 ${mine ? 'bg-white text-accent-ink' : 'bg-accent text-accent-fg'}`}>
        <Icon name="file" className="w-5 h-5 group-hover:hidden" />
        <Icon name="download" className="w-5 h-5 hidden group-hover:block" />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold text-[14px] truncate max-w-[220px]">{file.name}</span>
        <span className="block text-xs opacity-70">{fileSize(file.size)}</span>
      </span>
    </a>
  )
}

const ReplyBlock = ({ reply, mine, onJump, onOpenForeign, compact = false }) => {
  const foreign = !!reply.chat_id
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        if (foreign) onOpenForeign?.(reply)
        else onJump(reply.id)
      }}
      className={`block ${compact ? 'max-w-[220px]' : 'w-full'} text-left mb-1 pl-2 pr-2 py-1 rounded-lg border-l-[3px] cursor-pointer ${mine ? 'border-bubble-out-fg/70 bg-black/12' : 'border-accent bg-accent-soft'}`}
    >
      <span className={`flex items-center gap-1 text-[13px] font-bold truncate ${mine ? '' : 'text-accent-ink'}`}>
        {foreign && <Icon name="reply" className="w-3 h-3 shrink-0" />}
        <span className="truncate">{reply.sender_name}{foreign ? ` · ${reply.chat_title}` : ''}</span>
      </span>
      {reply.quote ? (
        <span className="block text-[13px] opacity-90 italic line-clamp-3 whitespace-pre-wrap">«{reply.quote}»</span>
      ) : (
        <span className="block text-[13px] opacity-80 truncate">{reply.text}</span>
      )}
    </button>
  )
}

// Стикер — без «пузыря», как в Telegram: картинка и время в полупрозрачной плашке.
const KlipyGif = ({ gif }) => {
  const w = Math.min(260, gif.w || 260)
  return (
    <img
      src={gif.url}
      alt={gif.title || 'GIF'}
      title={gif.title || 'GIF'}
      loading="lazy"
      referrerPolicy="no-referrer"
      draggable={false}
      className="block rounded-2xl bg-hover object-cover max-w-full"
      style={{ width: w, aspectRatio: `${gif.w || 1} / ${gif.h || 1}`, maxHeight: 320 }}
    />
  )
}

const BareBody = ({ msg, mine, isGroup, showAuthor, nameColor, meta, onJump, onOpenForeign, children }) => (
  <>
    {showAuthor && isGroup && !mine && msg.sender && (
      <p className="text-[13px] font-bold mb-0.5 px-2 py-0.5 rounded-full bg-panel/85 backdrop-blur" style={{ color: `color-mix(in oklab, ${nameColor}, var(--fg) var(--name-mix))` }}>{msg.sender.display_name}</p>
    )}
    {msg.reply_to && (
      <div className={`rounded-xl px-1 pt-1 ${mine ? 'bg-bubble-out text-bubble-out-fg' : 'bg-bubble-in text-bubble-in-fg'}`}>
        <ReplyBlock reply={msg.reply_to} mine={mine} onJump={onJump} onOpenForeign={onOpenForeign} compact />
      </div>
    )}
    {msg.forwarded_from && (
      <p className="text-[12px] font-semibold mb-0.5 px-2 py-0.5 rounded-full bg-black/30 text-white backdrop-blur-sm">
        <Icon name="forward" className="w-3 h-3 inline -mt-0.5 mr-1" />{msg.forwarded_from}
      </p>
    )}
    {children}
    <span className={`-mt-1 px-2 py-1 rounded-full text-[11px] bg-black/30 text-white backdrop-blur-sm [&_*]:!text-white [&>span]:!static [&>span]:!m-0`}>{meta}</span>
  </>
)

// Карточка ссылки: страницу заранее открыл сервер, картинка хранится у нас — сайт не видит читателей.
const LinkCard = ({ card, mine }) => {
  let host = card.site
  try {
    host = card.site || new URL(card.url).hostname
  } catch {
    /* оставляем как есть */
  }
  return (
    <a
      href={card.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={`mt-1.5 mb-0.5 flex flex-col gap-1 pl-2.5 pr-2 py-1.5 rounded-lg border-l-[3px] clear-both no-underline ${mine ? 'border-white/80 bg-white/12 hover:bg-white/18' : 'border-accent bg-accent-soft/60 hover:bg-accent-soft'}`}
    >
      <span className={`text-[12.5px] font-bold truncate ${mine ? '' : 'text-accent-ink'}`}>{host}</span>
      <span className="text-[13.5px] font-semibold leading-snug line-clamp-2">{card.title}</span>
      {card.description && <span className={`text-[12.5px] leading-snug line-clamp-3 ${mine ? 'opacity-85' : 'text-muted'}`}>{card.description}</span>}
      {card.image && <img src={absoluteUrl(card.image)} alt="" loading="lazy" className="mt-1 w-full max-h-52 object-cover rounded-md bg-black/10" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
    </a>
  )
}

// Какие сообщения уже были на экране: анимация появления — только для действительно новых,
// а не для всей истории при открытии чата и не повторно, когда «ждёт сети» сменяется сохранённым.
const seenMessages = new Set()
const isFreshMessage = (msg) => {
  const key = msg.client_id || msg.id
  if (key == null) return false
  if (seenMessages.has(key)) return false
  seenMessages.add(key)
  if (msg.client_id && msg.id != null) seenMessages.add(msg.id)
  while (seenMessages.size > 4096) seenMessages.delete(seenMessages.values().next().value)
  const at = Date.parse(msg.created_at || '')
  return !!msg.pending || (Number.isFinite(at) && Date.now() - at < 6000)
}

const NO_POP = new Set()
const reactionSig = (list) => (list || []).map((r) => `${r.emoji}\u0001${r.count}\u0001${r.mine ? 1 : 0}`).join('\u0002')
const changedReactions = (before, after) => {
  const old = new Set(before.split('\u0002'))
  const out = new Set()
  for (const part of after.split('\u0002')) if (part && !old.has(part)) out.add(part.split('\u0001')[0])
  return out
}

// По этим элементам нажатие работает как обычно — меню сообщения не открывается.
const TAP_IGNORE = 'button, a, video, audio, input, textarea, select, label, summary, [role=button], [role=slider], [contenteditable], [data-no-menu], .spoiler'
const bubbleEl = (node) => node?.closest?.('[data-bubble]') || null

const MessageBubble = ({ msg, mine, isGroup, isChannel, meUsername, showAuthor, showAvatar, readCount, members, secure, highlighted, onContext, onReact, onJump, onReply, onDecide, onVote, onClosePoll, onChecklist, onCommitment, onRetry, onOpenRef, onOpenThread, onHistory, translation, onCloseTranslation, onOpenForeign, selectMode = false, selected = false, onSelect }) => {
  const [revealed, setRevealed] = useState(false)
  const [fresh] = useState(() => isFreshMessage(msg))
  // Реакция «прыгает», только когда её счётчик изменился у уже показанного сообщения
  // (при открытии чата ничего не анимируется). Шаблон «предыдущее значение» из документации React.
  const reactSig = reactionSig(msg.reactions)
  const [prevReactSig, setPrevReactSig] = useState(reactSig)
  const [popped, setPopped] = useState(NO_POP)
  if (prevReactSig !== reactSig) {
    setPrevReactSig(reactSig)
    setPopped(changedReactions(prevReactSig, reactSig))
  }
  const timer = useRef(null)
  const longPress = useRef(null)
  const touchStart = useRef(null)
  const touchedAt = useRef(0)
  const fired = useRef(false)
  const tapTimer = useRef(null)
  const [swipe, setSwipe] = useState(0)
  const ignoreTapUntil = useRef(0)
  const delivery = useRef(null)
  const deliveryState = msg.pending ? 'pending' : msg.failed ? 'failed' : readCount > 0 ? 'read' : 'sent'
  const previousDelivery = useRef(deliveryState)
  useEffect(() => {
    const previous = previousDelivery.current
    previousDelivery.current = deliveryState
    if (previous === deliveryState || !delivery.current) return
    const level = motionLevel()
    if (level === 'off') return
    const animation = delivery.current.animate?.(level === 'full'
      ? [{ transform: 'scale(.65)', opacity: .5 }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }]
      : [{ opacity: .5 }, { opacity: 1 }], { duration: level === 'full' ? 240 : 120, easing: 'ease-out' })
    return () => animation?.cancel()
  }, [deliveryState])

  useEffect(() => () => {
    clearTimeout(timer.current)
    clearTimeout(tapTimer.current)
    clearTimeout(longPress.current)
  }, [])

  if (msg.kind === 'system') {
    return (
      <div className="flex justify-center my-2 px-4">
        <span className="px-3 py-1 rounded-full text-[13px] font-semibold bg-black/25 text-white dark:bg-white/10 backdrop-blur-sm text-center">{msg.text}</span>
      </div>
    )
  }

  const sealed = msg.is_confidential && !mine && !revealed && !msg.deleted
  const reveal = () => {
    if (!sealed) return
    setRevealed(true)
    api.post(`/api/messages/${msg.id}/reveal`).catch(() => {})
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setRevealed(false), 20000)
  }

  // Долгое нажатие на телефоне. Важно: Android после него сам шлёт contextmenu,
  // а при отпускании пальца — «призрачный» click. Оба события попадали в фон
  // только что открытого меню и закрывали его. Теперь они гасятся.
  const openMenu = (e) => {
    e.preventDefault()
    if (Date.now() - touchedAt.current < 1200) return // это касание — меню откроет таймер
    onContext(msg, { x: e.clientX, y: e.clientY, t0: e.timeStamp })
  }

  const onTouchStart = (e) => {
    if (e.touches.length !== 1 || selectMode || e.target.closest(TAP_IGNORE)) return onTouchCancel()
    ignoreTapUntil.current = 0
    const t = e.touches[0]
    touchedAt.current = Date.now()
    fired.current = false
    touchStart.current = { x: t.clientX, y: t.clientY }
    clearTimeout(longPress.current)
    longPress.current = setTimeout(() => {
      touchStart.current = null
      fired.current = true
      if (motionLevel() === 'full') navigator.vibrate?.(12) // лёгкий отклик, как в нативных мессенджерах
      onContext(msg, { x: t.clientX, y: t.clientY, touch: true, el: bubbleEl(e.target), t0: performance.now() })
    }, 420)
  }
  const onTouchMove = (e) => {
    if (!touchStart.current) return
    if (e.touches.length !== 1) return onTouchCancel()
    const dx = e.touches[0].clientX - touchStart.current.x
    const dy = Math.abs(e.touches[0].clientY - touchStart.current.y)
    if (Math.abs(dx) > 8 || dy > 8) clearTimeout(longPress.current)
    if (dy >= 30 || (dy > 10 && dy > Math.abs(dx))) return onTouchCancel()
    if (msg.deleted || !onReply) return
    const offset = replyOffset(dx, dy)
    if (offset) touchStart.current.dragged = true
    setSwipe(offset)
  }
  const onTouchEnd = (e) => {
    clearTimeout(longPress.current)
    touchedAt.current = Date.now()
    if (fired.current) {
      e.preventDefault() // не даём браузеру сгенерировать click после долгого нажатия
      fired.current = false
    }
    const start = touchStart.current
    if (start?.dragged) {
      ignoreTapUntil.current = Date.now() + 350
      const end = e.changedTouches[0]
      if (end && replyOffset(end.clientX - start.x, end.clientY - start.y) <= -REPLY_THRESHOLD) onReply?.(msg)
    }
    setSwipe(0)
    touchStart.current = null
  }
  // Одно нажатие по сообщению сразу открывает меню (как в Telegram). Второе быстрое
  // нажатие ловит уже само меню и превращает его в быструю реакцию.
  const onTap = (e) => {
    if (Date.now() < ignoreTapUntil.current) return
    if (sealed) return reveal()
    if (e.defaultPrevented || e.detail > 1 || fired.current) return
    if (e.target.closest(TAP_IGNORE)) return
    const sel = window.getSelection?.()
    if (sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode)) return // выделяют текст
    const el = e.currentTarget
    clearTimeout(tapTimer.current)
    onContext(msg, { x: e.clientX, y: e.clientY, touch: true, el, tap: true, t0: e.timeStamp })
  }

  const onTouchCancel = () => {
    clearTimeout(longPress.current)
    if (touchStart.current?.dragged) ignoreTapUntil.current = Date.now() + 350
    setSwipe(0)
    touchStart.current = null
  }

  const nameColor = msg.sender ? avatarColor(msg.sender.id) : undefined
  const isStickerMsg = msg.kind === 'sticker' && !!msg.sticker && !msg.deleted
  const isRound = msg.kind === 'round' && !!msg.file && !msg.deleted && !msg.pending
  const jumbo =
    msg.kind === 'text' && !msg.deleted && !msg.file && !msg.poll && !msg.checklist && !msg.request && !msg.is_confidential && !msg.bot_name && !translation ? jumboCount(msg.text) : 0
  const gif = msg.kind === 'gif' && !msg.deleted ? parseGif(msg.text) : null
  const isSticker = isStickerMsg || isRound || jumbo > 0 || !!gif
  const location = msg.kind === 'location' && !msg.deleted ? parseLocation(msg.text) : null
  const meta = (
    <span className={`float-right relative top-1.5 ml-2.5 -mr-0.5 inline-flex items-center gap-1 text-[11px] leading-none select-none ${mine ? 'text-bubble-out-fg/90' : 'text-muted'}`}>
      {msg.expires_at && <Countdown expiresAt={msg.expires_at} />}
      {isChannel && !msg.pending && (
        <span className="inline-flex items-center gap-0.5" title={tr("Участники, прочитавшие до этой публикации (без автора)")}>
          <Icon name="eye" className="w-3.5 h-3.5" />
          {readCount}
        </span>
      )}
      {msg.silent && !msg.deleted && <span title={tr("Отправлено без звука")}><Icon name="bellOff" className="w-3 h-3" /></span>}
      {msg.edited_at && !msg.deleted && (onHistory ? (
        <button type="button" onClick={(e) => { e.stopPropagation(); onHistory(msg) }} className="underline decoration-dotted underline-offset-2 cursor-pointer hover:opacity-100" title={tr("История изменений")}>{tr("изм.")}</button>
      ) : <span>{tr("изм.")}</span>)}
      {timeHM(msg.created_at)}
      {mine && !msg.deleted && !isChannel && (
        msg.pending ? (
          msg.queued ? (
            <span className="inline-flex items-center gap-0.5" title={tr("Нет сети — сообщение отправится само, когда связь вернётся")}>
              <Icon name="timer" className="w-3.5 h-3.5" /> {tr("ждёт сети")}
            </span>
          ) : (
            <span className="cw-delivery-status" data-state="sending" role="img" aria-label={tr("Отправляется")}><Icon name="timer" className="w-3.5 h-3.5" /></span>
          )
        ) : msg.failed ? (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRetry?.(msg) }}
            className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-white text-danger font-bold cursor-pointer"
            title={tr("Не отправлено — нажмите, чтобы повторить")}
          >
            <Icon name="refresh" className="w-3 h-3" /> {tr("Повторить")}
          </button>
        ) : (
          <span ref={delivery} className="cw-delivery-status" data-state={readCount > 0 ? 'read' : 'sent'} role="img" aria-label={readCount > 0 ? tr("Прочитано") : tr("Отправлено")}><Icon name={readCount > 0 ? 'checks' : 'check'} className={`w-4 h-4 ${readCount > 0 ? 'text-bubble-out-fg' : ''}`} strokeWidth={2.2} /></span>
        )
      )}
    </span>
  )

  return (
    <div
      id={`m-${msg.id}`}
      data-reply-drag={swipe ? "true" : "false"}
      className={`relative flex items-end gap-2 px-2 sm:px-4 ${showAuthor ? 'mt-2' : 'mt-[3px]'} ${mine ? 'justify-end' : 'justify-start'} ${highlighted ? 'animate-highlight' : ''} ${selectMode ? `cursor-pointer pl-11 sm:pl-12 ${selected ? 'bg-accent/12' : ''}` : ''}`}
      style={{ transform: swipe ? `translateX(${swipe}px)` : undefined, transition: swipe ? 'none' : undefined }}
      onClickCapture={
        selectMode
          ? (e) => {
              e.preventDefault()
              e.stopPropagation()
              if (!msg.deleted) onSelect?.(msg)
            }
          : undefined
      }
      role={selectMode ? 'checkbox' : undefined}
      aria-checked={selectMode ? selected : undefined}
    >
      {swipe < 0 && (
        <span className="cw-reply-hint" aria-hidden="true" data-ready={swipe <= -REPLY_THRESHOLD}
          style={{ opacity: Math.min(1, -swipe / REPLY_THRESHOLD) }}>
          <Icon name="reply" className="size-5" />
        </span>
      )}
      {selectMode && !msg.deleted && (
        <span
          className={`absolute left-3 sm:left-4 bottom-1.5 w-6 h-6 rounded-full border-2 grid place-items-center transition ${selected ? 'bg-accent border-accent text-accent-fg' : 'border-white/80 bg-black/15'}`}
          aria-hidden="true"
        >
          {selected && <Icon name="check" className="w-3.5 h-3.5" strokeWidth={3} />}
        </span>
      )}
      {isGroup && !isChannel && !mine && (
        <div className="w-9 shrink-0">{showAvatar && msg.sender && <Avatar src={members?.[msg.sender.id]?.avatar ?? msg.sender.avatar} name={members?.[msg.sender.id]?.display_name || msg.sender.display_name} id={msg.sender.id} size={36} />}</div>
      )}
      <div
        onContextMenu={openMenu}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        onDoubleClick={(e) => {
          clearTimeout(tapTimer.current)
          if (msg.deleted || e.target.closest('button, a, video, input, textarea')) return
          window.getSelection?.()?.removeAllRanges()
          onReact(msg, getQuickReaction())
        }}
        className={
          isSticker
            ? `relative max-w-[min(84%,560px)] flex flex-col ${mine ? 'items-end' : 'items-start'} select-none ${fresh ? (mine ? 'msg-new-out' : 'msg-new-in') : ''}`
            : `cw-message bubble relative max-w-[min(84%,560px)] px-3 pt-1.5 pb-2 rounded-[20px] text-[15px] leading-[1.4] break-words ${
                mine ? 'bubble-out' : 'bubble-in'
              } ${mine ? `${showAuthor ? '' : 'rounded-tr-[7px]'} ${showAvatar ? 'rounded-br-[6px] bubble-tail-out' : 'rounded-br-[7px]'}` : `${showAuthor ? '' : 'rounded-tl-[7px]'} ${showAvatar ? 'rounded-bl-[6px] bubble-tail-in' : 'rounded-bl-[7px]'}`} ${sealed ? 'sealed cursor-pointer' : ''} ${secure ? 'no-copy' : ''} ${fresh ? (mine ? 'msg-new-out' : 'msg-new-in') : ''}`
        }
        onClick={onTap}
        data-bubble=""
      >
        {isSticker ? (
          <BareBody msg={msg} mine={mine} isGroup={isGroup && !isChannel} showAuthor={showAuthor} nameColor={nameColor} meta={meta} onJump={onJump} onOpenForeign={onOpenForeign}>
            {gif ? (
              <KlipyGif gif={gif} />
            ) : isRound ? (
              <RoundVideo file={msg.file} />
            ) : jumbo === 1 && animatedFile(msg.text) ? (
              <span className="block py-0.5 animate-pop">
                <AnimatedEmoji emoji={msg.text.trim()} size={128} title={msg.text} />
              </span>
            ) : jumbo ? (
              <span className={`block leading-none py-1 select-text ${jumbo === 1 ? 'text-[64px] animate-pop' : jumbo === 2 ? 'text-[52px]' : 'text-[44px]'}`} role="img" aria-label={msg.text}>{msg.text}</span>
            ) : (
              <span className="block drop-shadow-sm" title={tr("Стикер")}>
                <StickerView sticker={msg.sticker} file={msg.file} size={150} />
              </span>
            )}
          </BareBody>
        ) : (
        <>
        {msg.bot_name && (
          <p className={`inline-flex items-center gap-1 text-[13px] font-bold mb-0.5 ${mine ? '' : 'text-accent-ink'}`}>🤖 {msg.bot_name}<span className={`text-[10px] font-bold uppercase px-1 rounded ${mine ? 'bg-white/20' : 'bg-accent-soft'}`}>{tr("бот")}</span></p>
        )}
        {showAuthor && isGroup && !isChannel && !mine && msg.sender && !msg.bot_name && (
          <p className="text-[13px] font-bold mb-0.5" style={{ color: `color-mix(in oklab, ${nameColor}, var(--fg) var(--name-mix))` }}>{msg.sender.display_name}</p>
        )}
        {msg.urgent && !msg.deleted && (
          <p className={`inline-flex items-center gap-1 text-[12px] font-bold mb-0.5 ${mine ? 'text-white/90' : 'text-accent-ink'}`}>{tr("⚡ Срочно")}</p>
        )}
        {msg.forwarded_from && (
          <p className={`text-[13px] mb-1 ${mine ? 'opacity-80' : 'text-accent-ink'}`}>
            <Icon name="forward" className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
            {tr("Переслано от")} <b>{msg.forwarded_from}</b>
          </p>
        )}
        {msg.reply_to && <ReplyBlock reply={msg.reply_to} mine={mine} onJump={onJump} onOpenForeign={onOpenForeign} />}
        {msg.deleted ? (
          <p className="italic opacity-60 flex items-center gap-1.5"><Icon name="trash" className="w-4 h-4" />{tr("Сообщение удалено")}{meta}</p>
        ) : sealed ? (
          <p className="flex items-center gap-2 py-1 font-semibold text-seal">
            <Icon name="lock" className="w-[18px] h-[18px]" />
            {tr("Конфиденциально — нажмите, чтобы прочитать")}
            {meta}
          </p>
        ) : (
          <>
            {msg.is_confidential && (
              <p className={`flex items-center gap-1 text-[12px] font-bold mb-0.5 ${mine ? 'opacity-90' : 'text-seal'}`}>
                <Icon name="lock" className="w-3.5 h-3.5" /> {tr("Только для глаз")}{mine ? '' : tr(" · закроется через 20 с")}
              </p>
            )}
            {msg.file && <FileBlock file={msg.file} mine={mine} progress={msg.uploadProgress} />}
            {location ? (
              <LocationCard loc={location} mine={mine} meta={meta} />
            ) : msg.kind === 'contact' ? (
              <ContactCard user={msg.contact} mine={mine} meta={meta} />
            ) : msg.checklist ? (
              <>
                <ChecklistCard
                  list={msg.checklist}
                  title={msg.text}
                  mine={mine}
                  onToggle={(item) => onChecklist(msg, 'toggle', { item })}
                  onAdd={(text) => onChecklist(msg, 'items', { text })}
                />
                <p className="h-3">{meta}</p>
              </>
            ) : msg.poll ? (
              <>
                <PollCard poll={msg.poll} question={msg.text} mine={mine} onVote={(options) => onVote(msg, options)} onClose={() => onClosePoll(msg)} />
                <p className="h-3">{meta}</p>
              </>
            ) : msg.request ? (
              <>
                {msg.text && <p className="whitespace-pre-wrap"><RichText canCopy={!secure && !msg.is_confidential} text={msg.text} mine={mine} meUsername={meUsername} mentionAll={msg.mention_all} /></p>}
                <VisaCard request={msg.request} mine={mine} onDecide={(decision, comment) => onDecide(msg, decision, comment)} />
                <p className="h-3">{meta}</p>
              </>
            ) : msg.text ? (
              <>
                <p className="whitespace-pre-wrap">
                  <RichText canCopy={!secure && !msg.is_confidential} text={msg.text} mine={mine} meUsername={meUsername} mentionAll={msg.mention_all} />
                  {meta}
                </p>
                {msg.link_preview && <LinkCard card={msg.link_preview} mine={mine} />}
              </>
            ) : (
              <p className="h-3">{meta}</p>
            )}
          </>
        )}
        {translation && !msg.deleted && !sealed && (
          <div className={`mt-1.5 pt-1.5 border-t clear-both ${mine ? 'border-white/25' : 'border-line'}`}>
            <p className={`flex items-center gap-1 text-[11.5px] font-bold mb-0.5 ${mine ? 'opacity-80' : 'text-accent-ink'}`}>
              🌐 {translation.loading ? tr("Перевожу…") : translation.error ? tr("Не удалось перевести") : tr("Перевод · {value0}", { value0: translation.label })}
              <button type="button" onClick={(e) => { e.stopPropagation(); onCloseTranslation?.(msg) }} className="ml-auto opacity-70 hover:opacity-100 cursor-pointer" aria-label={tr("Скрыть перевод")}>
                <Icon name="x" className="w-3.5 h-3.5" />
              </button>
            </p>
            {translation.loading ? (
              <span className="block h-3 w-2/3 rounded bg-current opacity-15 animate-pulse" />
            ) : (
              <p className="whitespace-pre-wrap text-[14.5px]">{translation.error || translation.text}</p>
            )}
          </div>
        )}
        </>
        )}
        {msg.commitment && !msg.deleted && !sealed && onCommitment && (
          <CommitmentChip c={msg.commitment} mine={mine} onAction={(action, body) => onCommitment(msg, action, body)} />
        )}
        {msg.ref && !msg.deleted && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpenRef?.(msg.ref) }}
            className={`mt-1.5 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[12.5px] font-semibold cursor-pointer ${mine ? 'bg-white/20 hover:bg-white/30' : 'bg-accent-soft text-accent-ink'}`}
          >
            <Icon name="reply" className="w-3.5 h-3.5" /> {tr("Перейти к сообщению")}
          </button>
        )}
        {msg.reply_count > 0 && onOpenThread && !msg.deleted && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpenThread(msg) }}
            className={`mt-1.5 mr-1 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[12.5px] font-semibold cursor-pointer clear-both ${mine ? 'bg-white/20 hover:bg-white/30' : 'bg-accent-soft text-accent-ink hover:brightness-95'}`}
          >
            <Icon name="chat" className="w-3.5 h-3.5" />
            {msg.reply_count} {plural(msg.reply_count, 'ответ', 'ответа', 'ответов')}
          </button>
        )}
        {msg.reactions?.length > 0 && !msg.deleted && (
          <div className="flex flex-wrap gap-1 mt-1.5 clear-both">
            {msg.reactions.map((r) => (
              <button
                key={r.emoji}
                aria-pressed={!!r.mine}
                type="button"
                onClick={(e) => { e.stopPropagation(); onReact(msg, r.emoji) }}
                title={members ? r.user_ids.map((id) => members[id]?.display_name).filter(Boolean).join(', ') : undefined}
                className={`h-7 pl-1.5 pr-2 rounded-full flex items-center gap-1 text-[13px] font-bold tabular-nums transition-transform active:scale-90 cursor-pointer ${
                  r.mine ? (mine ? 'react-mine-out' : 'react-mine-in') : mine ? 'react-out' : 'react-in'
                } cw-reaction`}
              >
                <span key={`${r.count}:${r.mine}`} className={`text-base leading-none ${popped.has(r.emoji) ? 'react-pop' : ''}`}>{r.emoji}</span>
                {r.count}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(MessageBubble)
