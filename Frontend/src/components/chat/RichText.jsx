// Лёгкая разметка, как в Telegram: **жирный**, _курсив_, ~~зачёркнутый~~, `код`,
// ```блок кода```, ||спойлер||, ссылки, @упоминания и #хэштеги. HTML не используется — только React-узлы.
import { useState } from 'react'

const TOKEN = /(```[\s\S]+?```|`[^`\n]+`|\|\|[^|\n]+?\|\||\*\*[^*\n]+\*\*|~~[^~\n]+~~|(?<![\w])_[^_\n]+_(?![\w])|https?:\/\/[^\s<]+[^\s<.,;:!?)\]"']|@(?:все|[a-zA-Z0-9_.]{3,32})|(?<![\p{L}\d_&/#])#[\p{L}\d_]{2,40})/gu

// Спойлер: текст скрыт «шумом», пока его не нажмут.
const Spoiler = ({ children }) => {
  const [open, setOpen] = useState(false)
  return (
    <span
      role={open ? undefined : 'button'}
      tabIndex={open ? undefined : 0}
      aria-label={open ? undefined : 'Скрытый текст — нажмите, чтобы показать'}
      onClick={(e) => {
        if (open) return
        e.stopPropagation()
        setOpen(true)
      }}
      onKeyDown={(e) => !open && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen(true))}
      className={open ? 'spoiler-open' : 'spoiler rounded px-0.5 cursor-pointer select-none'}
    >
      <span className={open ? '' : 'opacity-0'}>{children}</span>
    </span>
  )
}

const ALL = /^@(all|все|everyone)$/i

const renderInline = (text, mine, meUsername, mentionAll = false, keyBase = 'k') => {
  const out = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0]
    if (m.index > last) out.push(text.slice(last, m.index))
    const key = `${keyBase}-${i++}`
    if (t.startsWith('```')) {
      out.push(
        <pre key={key} className={`my-1 px-2.5 py-2 rounded-lg text-[13px] font-mono whitespace-pre-wrap overflow-x-auto ${mine ? 'bg-black/20' : 'bg-raised border border-line'}`}>
          {t.slice(3, -3).replace(/^\n/, '')}
        </pre>,
      )
    } else if (t.startsWith('||')) {
      out.push(<Spoiler key={key}>{renderInline(t.slice(2, -2), mine, meUsername, mentionAll, key)}</Spoiler>)
    } else if (t.startsWith('#')) {
      out.push(
        <button
          key={key}
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            window.dispatchEvent(new CustomEvent('bastion:hashtag', { detail: t }))
          }}
          className={`font-semibold cursor-pointer hover:underline ${mine ? 'underline decoration-1 underline-offset-2' : 'text-accent-ink'}`}
        >
          {t}
        </button>,
      )
    } else if (t.startsWith('`')) {
      out.push(<code key={key} className={`px-1 py-0.5 rounded text-[13px] font-mono ${mine ? 'bg-black/20' : 'bg-raised'}`}>{t.slice(1, -1)}</code>)
    } else if (t.startsWith('**')) {
      out.push(<strong key={key} className="font-semibold">{t.slice(2, -2)}</strong>)
    } else if (t.startsWith('~~')) {
      out.push(<s key={key}>{t.slice(2, -2)}</s>)
    } else if (t.startsWith('_')) {
      out.push(<em key={key}>{t.slice(1, -1)}</em>)
    } else if (t.startsWith('http')) {
      out.push(
        <a key={key} href={t} target="_blank" rel="noopener noreferrer" className="underline decoration-1 underline-offset-2 break-all hover:opacity-80" onClick={(e) => e.stopPropagation()}>
          {t}
        </a>,
      )
    } else if (t.startsWith('@')) {
      const isMe = (meUsername && t.slice(1).toLowerCase() === meUsername.toLowerCase()) || (mentionAll && ALL.test(t))
      out.push(
        <span key={key} className={`font-semibold rounded px-0.5 ${isMe ? (mine ? 'bg-white/25' : 'bg-accent text-accent-fg') : mine ? 'underline decoration-1 underline-offset-2' : 'text-accent-ink'}`}>
          {t}
        </span>,
      )
    }
    last = m.index + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const RichText = ({ text, mine = false, meUsername, mentionAll = false }) => <>{renderInline(text, mine, meUsername, mentionAll)}</>

export default RichText
