import { tr } from '../../lib/i18n.js'
// Лёгкая разметка, как в Telegram: **жирный**, _курсив_, ~~зачёркнутый~~, `код`,
// ```блок кода```, ||спойлер||, ссылки, @упоминания и #хэштеги. HTML не используется — только React-узлы.
import { useState, useEffect, useRef } from 'react'

const TOKEN = /(```[\s\S]+?```|`[^`\n]+`|\|\|[^|\n]+?\|\||\*\*[^*\n]+\*\*|~~[^~\n]+~~|(?<![\w])_[^_\n]+_(?![\w])|https?:\/\/[^\s<]+[^\s<.,;:!?)\]"']|@(?:все|[a-zA-Z0-9_.]{3,32})|(?<![\p{L}\d_&/#])#[\p{L}\d_]{2,40})/gu

// Удержание можно прервать. Клавиатура и вспомогательные технологии используют обычную активацию.
const Spoiler = ({ children }) => {
  const [open, setOpen] = useState(false)
  const timer = useRef(null)
  const clear = () => clearTimeout(timer.current)
  useEffect(() => () => clearTimeout(timer.current), [])
  if (open) return <span className="spoiler-open">{children}</span>
  return <button type="button" className="hold-spoiler" title={tr("Удерживайте, чтобы раскрыть")}
    aria-label={tr("Скрытый текст. Удерживайте или нажмите Enter")}
    onPointerDown={e => { if (e.button !== 0) return; e.stopPropagation(); clear(); timer.current = setTimeout(() => setOpen(true), 480) }}
    onPointerLeave={clear} onPointerUp={clear} onPointerCancel={clear} onBlur={clear}
    onContextMenu={e=>{e.preventDefault();e.stopPropagation()}}
    onClick={e=>{e.stopPropagation(); if (e.detail === 0) setOpen(true)}}>{tr("Удерживайте")}</button>
}

const languages = { js:'JavaScript', javascript:'JavaScript', ts:'TypeScript', typescript:'TypeScript', py:'Python', python:'Python', css:'CSS', html:'HTML', sql:'SQL', json:'JSON', bash:'Bash', sh:'Shell', cpp:'C++', go:'Go', rust:'Rust', java:'Java', text:'Текст' }
const CodeBlock = ({ raw, canCopy }) => {
  const [status, setStatus] = useState('')
  const newline = raw.indexOf('\n')
  const tag = newline < 0 ? '' : raw.slice(0,newline).trim().toLowerCase()
  const language = Object.hasOwn(languages,tag) ? languages[tag] : null
  const code = language ? raw.slice(newline+1) : raw.replace(/^\n/, '')
  return <span className="message-code">
    <span className="code-toolbar"><span>{language || tr("Код")}</span>
      {canCopy && <button type="button" onClick={async e=>{
        e.stopPropagation()
        try { await navigator.clipboard.writeText(code); setStatus('Скопировано') }
        catch { setStatus('Копирование недоступно') }
      }}>{status || tr("Копировать")}</button>}
    </span><code>{code}</code>
  </span>
}

const ALL = /^@(all|все|everyone)$/i

const renderInline = (text, mine, meUsername, mentionAll = false, keyBase = 'k', canCopy = false) => {
  const out = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0]
    if (m.index > last) out.push(text.slice(last, m.index))
    const key = `${keyBase}-${i++}`
    if (t.startsWith('```')) {
      out.push(<CodeBlock key={key} raw={t.slice(3,-3)} canCopy={canCopy} />)
    } else if (t.startsWith('||')) {
      out.push(<Spoiler key={key}>{renderInline(t.slice(2, -2), mine, meUsername, mentionAll, key, canCopy)}</Spoiler>)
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

const RichText = ({ text, mine = false, meUsername, mentionAll = false, canCopy = false }) => <>{renderInline(text, mine, meUsername, mentionAll, 'k', canCopy)}</>

export default RichText
