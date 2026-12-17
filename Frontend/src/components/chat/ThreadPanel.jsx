import { tr } from '../../lib/i18n.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { plural } from '../../lib/format'
import { IconButton, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import MessageBubble from './MessageBubble'

// Обсуждение (тред): исходное сообщение и вся цепочка ответов на него — в боковой панели,
// чтобы спорить о договоре, не теряя основную ленту. Ответы появляются и в общем чате.
const ThreadPanel = ({ root, chatMessages, meId, meUsername, isGroup, canPost, members, bubbleProps, onClose, onJump, onSent, toast }) => {
  const [server, setServer] = useState([])
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [target, setTarget] = useState(null)
  const [busy, setBusy] = useState(false)
  const endRef = useRef(null)
  const areaRef = useRef(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    api
      .get(`/api/messages/${root.id}/thread`)
      .then((r) => alive && setServer(r.messages))
      .catch((e) => alive && toast(e.message, 'error'))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [root.id, toast])

  // Сервер дал снимок, а живая лента чата приносит новые ответы и правки без лишних запросов.
  const thread = useMemo(() => {
    const byId = new Map(server.map((m) => [m.id, m]))
    for (const m of chatMessages) if (byId.has(m.id)) byId.set(m.id, { ...byId.get(m.id), ...m })
    if (!byId.has(root.id)) byId.set(root.id, root)
    const ids = new Set(byId.keys())
    let grew = true
    while (grew) {
      grew = false
      for (const m of chatMessages) {
        if (!ids.has(m.id) && m.reply_to?.id && ids.has(m.reply_to.id)) {
          ids.add(m.id)
          byId.set(m.id, m)
          grew = true
        }
      }
    }
    return [...byId.values()].filter((m) => typeof m.id === 'number').sort((a, b) => a.id - b.id)
  }, [server, chatMessages, root])

  const head = thread.find((m) => m.id === root.id) || root
  const replies = thread.filter((m) => m.id !== root.id)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [replies.length])

  const send = async () => {
    const clean = text.trim()
    if (!clean || busy) return
    setBusy(true)
    try {
      const saved = await api.post(`/api/chats/${root.chat_id}/messages`, { text: clean, reply_to_id: (target || root).id })
      onSent(saved)
      setText('')
      setTarget(null)
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const bubble = (m) => (
    <MessageBubble
      key={m.id}
      msg={{ ...m, reply_count: 0, reply_to: m.reply_to && m.reply_to.id !== root.id ? m.reply_to : null }}
      mine={m.sender?.id === meId}
      isGroup={isGroup}
      isChannel={false}
      meUsername={meUsername}
      showAuthor
      showAvatar
      readCount={0}
      members={members}
      secure={false}
      highlighted={false}
      onJump={onJump}
      onReply={(msg) => { setTarget(msg); areaRef.current?.focus() }}
      {...bubbleProps}
    />
  )

  return (
    <aside className="fixed inset-0 z-40 md:static md:z-auto md:w-[380px] shrink-0 bg-panel md:border-l border-line flex flex-col animate-fade md:animate-none" aria-label={tr("Обсуждение")}>
      <header className="h-14 sm:h-16 shrink-0 flex items-center gap-2 px-2 border-b border-line safe-top">
        <IconButton icon="x" label={tr("Закрыть обсуждение")} onClick={onClose} />
        <div className="flex-1 min-w-0">
          <p className="font-bold">{tr("Обсуждение")}</p>
          <p className="text-[12.5px] text-muted">{replies.length ? `${replies.length} ${plural(replies.length, 'ответ', 'ответа', 'ответов')}` : tr("пока без ответов")}</p>
        </div>
        <IconButton icon="reply" label={tr("Показать в чате")} onClick={() => onJump(root.id)} />
      </header>
      <div className="flex-1 overflow-y-auto py-3 bg-raised/40">
        {bubble(head)}
        <div className="flex items-center gap-3 px-4 my-3 text-[12.5px] font-semibold text-muted">
          <span className="flex-1 h-px bg-line" />
          {replies.length ? `${replies.length} ${plural(replies.length, 'ответ', 'ответа', 'ответов')}` : tr("Начните обсуждение")}
          <span className="flex-1 h-px bg-line" />
        </div>
        {loading && !replies.length ? <div className="py-6 grid place-items-center"><Spinner /></div> : replies.map(bubble)}
        <div ref={endRef} />
      </div>
      {canPost ? (
        <div className="shrink-0 p-2 border-t border-line safe-bottom">
          {target && (
            <div className="flex items-center gap-2 px-2 pb-1.5 text-[12.5px]">
              <Icon name="reply" className="w-4 h-4 text-accent-ink" />
              <span className="flex-1 truncate text-muted">{tr("Ответ")} {target.sender?.display_name}: {target.text}</span>
              <IconButton icon="x" label={tr("Отменить ответ")} onClick={() => setTarget(null)} className="w-7 h-7" size="w-3.5 h-3.5" />
            </div>
          )}
          <div className="flex items-end gap-1 rounded-[20px] bg-raised border border-line px-1">
            <textarea
              ref={areaRef}
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  send()
                }
              }}
              placeholder={tr("Ответить в обсуждении")}
              aria-label={tr("Ответ в обсуждении")}
              className="flex-1 resize-none bg-transparent outline-none focus-visible:outline-none py-2.5 px-2 text-[15px] max-h-32"
            />
            <button
              type="button"
              onClick={send}
              disabled={!text.trim() || busy}
              className="m-1 w-9 h-9 rounded-full grid place-items-center bg-accent text-accent-fg disabled:opacity-40 cursor-pointer shrink-0"
              aria-label={tr("Отправить в обсуждение")}
            >
              <Icon name="send" className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      ) : (
        <p className="shrink-0 p-3 text-center text-sm text-muted border-t border-line safe-bottom">{tr("Писать здесь могут только администраторы")}</p>
      )}
    </aside>
  )
}

export default ThreadPanel
