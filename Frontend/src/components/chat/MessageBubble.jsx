import { memo, useEffect, useRef, useState } from 'react'
import { absoluteUrl, api } from '../../lib/api'
import { avatarColor, fileSize, timeHM } from '../../lib/format'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'
import VisaCard from './VisaCard'
import RichText from './RichText'
import PollCard from './PollCard'
import { VideoPlayer, VoicePlayer } from './MediaPlayer'

const Countdown = ({ expiresAt }) => {
  const [left, setLeft] = useState(() => Math.max(0, Math.round((new Date(expiresAt) - Date.now()) / 1000)))
  useEffect(() => {
    const id = setInterval(() => setLeft(Math.max(0, Math.round((new Date(expiresAt) - Date.now()) / 1000))), 1000)
    return () => clearInterval(id)
  }, [expiresAt])
  const label = left >= 86400 ? `${Math.ceil(left / 86400)}д` : left >= 3600 ? `${Math.ceil(left / 3600)}ч` : left >= 60 ? `${Math.ceil(left / 60)}м` : `${left}с`
  return (
    <span className="inline-flex items-center gap-0.5" title="Сообщение исчезнет">
      <Icon name="timer" className="w-3 h-3" />
      {label}
    </span>
  )
}

const FileBlock = ({ file, mine }) => {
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

const MessageBubble = ({ msg, mine, isGroup, isChannel, meUsername, showAuthor, showAvatar, readCount, members, secure, highlighted, onContext, onReact, onJump, onReply, onDecide, onVote, onClosePoll }) => {
  const [revealed, setRevealed] = useState(false)
  const timer = useRef(null)
  const longPress = useRef(null)
  const touchStart = useRef(null)
  const [swipe, setSwipe] = useState(0)

  useEffect(() => () => clearTimeout(timer.current), [])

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

  const openMenu = (e) => {
    e.preventDefault()
    const point = e.touches?.[0] || e
    onContext(msg, { x: point.clientX, y: point.clientY })
  }

  const onTouchStart = (e) => {
    const t = e.touches[0]
    touchStart.current = { x: t.clientX, y: t.clientY }
    longPress.current = setTimeout(() => {
      touchStart.current = null
      onContext(msg, { x: t.clientX, y: t.clientY })
    }, 450)
  }
  const onTouchMove = (e) => {
    if (!touchStart.current) return
    const dx = e.touches[0].clientX - touchStart.current.x
    const dy = Math.abs(e.touches[0].clientY - touchStart.current.y)
    if (Math.abs(dx) > 8 || dy > 8) clearTimeout(longPress.current)
    // Свайп влево — ответить (как в Telegram).
    if (dx < 0 && dy < 30) setSwipe(Math.max(dx, -70))
  }
  const onTouchEnd = () => {
    clearTimeout(longPress.current)
    if (swipe <= -55) onReply(msg)
    setSwipe(0)
    touchStart.current = null
  }

  const nameColor = msg.sender ? avatarColor(msg.sender.id) : undefined
  const meta = (
    <span className={`float-right relative top-1.5 ml-2.5 -mr-0.5 inline-flex items-center gap-1 text-[11px] leading-none select-none ${mine ? 'text-bubble-out-fg/65' : 'text-muted'}`}>
      {msg.expires_at && <Countdown expiresAt={msg.expires_at} />}
      {isChannel && !msg.pending && (
        <span className="inline-flex items-center gap-0.5" title="Просмотры">
          <Icon name="eye" className="w-3.5 h-3.5" />
          {readCount + (mine ? 0 : 1)}
        </span>
      )}
      {msg.edited_at && !msg.deleted && <span>изм.</span>}
      {timeHM(msg.created_at)}
      {mine && !msg.deleted && !isChannel && (
        msg.pending ? (
          <Icon name="timer" className="w-3.5 h-3.5" />
        ) : msg.failed ? (
          <span className="text-danger font-bold">!</span>
        ) : (
          <Icon name={readCount > 0 ? 'checks' : 'check'} className={`w-4 h-4 ${readCount > 0 ? 'text-bubble-out-fg' : ''}`} strokeWidth={2.2} />
        )
      )}
    </span>
  )

  return (
    <div
      id={`m-${msg.id}`}
      className={`flex items-end gap-2 px-2 sm:px-4 ${showAuthor || !isGroup ? 'mt-1.5' : 'mt-0.5'} ${mine ? 'justify-end' : 'justify-start'} ${highlighted ? 'animate-highlight' : ''}`}
      style={{ transform: swipe ? `translateX(${swipe}px)` : undefined, transition: swipe ? 'none' : 'transform .2s' }}
    >
      {isGroup && !isChannel && !mine && (
        <div className="w-9 shrink-0">{showAvatar && msg.sender && <Avatar src={msg.sender.avatar} name={msg.sender.display_name} id={msg.sender.id} size={36} />}</div>
      )}
      <div
        onContextMenu={openMenu}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onDoubleClick={() => !msg.deleted && onReact(msg, '👍')}
        className={`relative max-w-[min(84%,560px)] px-3 pt-1.5 pb-2 rounded-[18px] shadow-[var(--bubble-shadow)] text-[15px] leading-[1.4] break-words ${
          mine ? 'bg-bubble-out text-bubble-out-fg' : 'bg-bubble-in text-bubble-in-fg'
        } ${showAvatar ? (mine ? 'rounded-br-[5px] bubble-tail-out' : 'rounded-bl-[5px] bubble-tail-in') : ''} ${sealed ? 'sealed cursor-pointer' : ''} ${secure ? 'no-copy' : ''}`}
        onClick={reveal}
      >
        {showAuthor && isGroup && !isChannel && !mine && msg.sender && (
          <p className="text-[13px] font-bold mb-0.5" style={{ color: nameColor }}>{msg.sender.display_name}</p>
        )}
        {msg.forwarded_from && (
          <p className={`text-[13px] mb-1 ${mine ? 'opacity-80' : 'text-accent-ink'}`}>
            <Icon name="forward" className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
            Переслано от <b>{msg.forwarded_from}</b>
          </p>
        )}
        {msg.reply_to && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onJump(msg.reply_to.id) }}
            className={`block w-full text-left mb-1 pl-2 pr-2 py-1 rounded-lg border-l-[3px] cursor-pointer ${mine ? 'border-bubble-out-fg/70 bg-black/12' : 'border-accent bg-accent-soft'}`}
          >
            <span className={`block text-[13px] font-bold truncate ${mine ? '' : 'text-accent-ink'}`}>{msg.reply_to.sender_name}</span>
            <span className="block text-[13px] opacity-80 truncate">{msg.reply_to.text}</span>
          </button>
        )}
        {msg.deleted ? (
          <p className="italic opacity-60 flex items-center gap-1.5"><Icon name="trash" className="w-4 h-4" />Сообщение удалено{meta}</p>
        ) : sealed ? (
          <p className="flex items-center gap-2 py-1 font-semibold text-seal">
            <Icon name="lock" className="w-[18px] h-[18px]" />
            Конфиденциально — нажмите, чтобы прочитать
            {meta}
          </p>
        ) : (
          <>
            {msg.is_confidential && (
              <p className={`flex items-center gap-1 text-[12px] font-bold mb-0.5 ${mine ? 'opacity-90' : 'text-seal'}`}>
                <Icon name="lock" className="w-3.5 h-3.5" /> Только для глаз{mine ? '' : ' · закроется через 20 с'}
              </p>
            )}
            {msg.file && <FileBlock file={msg.file} mine={mine} />}
            {msg.poll ? (
              <>
                <PollCard poll={msg.poll} question={msg.text} mine={mine} onVote={(options) => onVote(msg, options)} onClose={() => onClosePoll(msg)} />
                <p className="h-3">{meta}</p>
              </>
            ) : msg.request ? (
              <>
                {msg.text && <p className="whitespace-pre-wrap"><RichText text={msg.text} mine={mine} meUsername={meUsername} /></p>}
                <VisaCard request={msg.request} mine={mine} onDecide={(decision, comment) => onDecide(msg, decision, comment)} />
                <p className="h-3">{meta}</p>
              </>
            ) : msg.text ? (
              <p className="whitespace-pre-wrap">
                <RichText text={msg.text} mine={mine} meUsername={meUsername} />
                {meta}
              </p>
            ) : (
              <p className="h-3">{meta}</p>
            )}
          </>
        )}
        {msg.reactions?.length > 0 && !msg.deleted && (
          <div className="flex flex-wrap gap-1 mt-1.5 clear-both">
            {msg.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                onClick={(e) => { e.stopPropagation(); onReact(msg, r.emoji) }}
                title={members ? r.user_ids.map((id) => members[id]?.display_name).filter(Boolean).join(', ') : undefined}
                className={`h-7 pl-1.5 pr-2 rounded-full flex items-center gap-1 text-[13px] font-bold transition cursor-pointer ${
                  r.mine ? (mine ? 'bg-bubble-out-fg text-bubble-out' : 'bg-accent text-accent-fg') : mine ? 'bg-black/15' : 'bg-accent-soft text-accent-ink'
                }`}
              >
                <span className="text-base leading-none">{r.emoji}</span>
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
