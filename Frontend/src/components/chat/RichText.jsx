// Лёгкая разметка, как в Telegram: **жирный**, _курсив_, ~~зачёркнутый~~, `код`,
// ```блок кода```, ссылки и @упоминания. HTML не используется — только React-узлы.
const TOKEN = /(```[\s\S]+?```|`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|(?<![\w])_[^_\n]+_(?![\w])|https?:\/\/[^\s<]+[^\s<.,;:!?)\]"']|@(?:все|[a-zA-Z0-9_.]{3,32}))/g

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
