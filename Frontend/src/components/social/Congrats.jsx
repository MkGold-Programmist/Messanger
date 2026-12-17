import { tr } from '../../lib/i18n.js'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { plural } from '../../lib/format'
import { useApp } from '../../context/AppContext'
import { celebrationEmoji, celebrationTitle } from '../../lib/social'
import { Avatar, Button, Modal } from '../ui/kit'

const defaultText = (c) => {
  const name = c.user.display_name.split(' ')[0]
  return c.kind === 'birthday'
    ? `${name}, с днём рождения! 🎂 Здоровья, сил и классных проектов!`
    : `${name}, поздравляю с годовщиной в компании! 🎉 Уже ${c.years} ${plural(c.years, 'год', 'года', 'лет')} вместе — спасибо, что ты с нами!`
}

// «Поздравить»: публично в ленте или лично в чате.
export const CongratsModal = ({ celebration, onClose, onDone }) => {
  const { toast } = useApp()
  const navigate = useNavigate()
  const [text, setText] = useState(() => (celebration ? defaultText(celebration) : ''))
  const [busy, setBusy] = useState(false)
  if (!celebration) return null
  const c = celebration
  const toFeed = async () => {
    setBusy(true)
    try {
      await api.post('/api/feed', { kind: 'celebrate', text: text.trim(), thanks_to: [c.user.id] })
      toast(tr("Поздравление опубликовано в ленте 🎉"))
      onDone?.()
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const toChat = async () => {
    setBusy(true)
    try {
      const chat = await api.post('/api/chats/direct', { user_id: c.user.id })
      await api.post(`/api/chats/${chat.id}/messages`, { text: text.trim() })
      onClose()
      navigate(`/c/${chat.id}`)
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Поздравить")}
      footer={
        <>
          <Button variant="soft" disabled={busy || !text.trim()} onClick={toChat}>{tr("Лично в чат")}</Button>
          <Button loading={busy} disabled={!text.trim()} onClick={toFeed}>{tr("В ленту")}</Button>
        </>
      }
    >
      <div className="flex items-center gap-3 mb-3">
        <Avatar src={c.user.avatar} name={c.user.display_name} id={c.user.id} size={48} />
        <div>
          <p className="font-bold">{c.user.display_name}</p>
          <p className="text-[13px] text-muted">{celebrationEmoji(c)} {celebrationTitle(c)}</p>
        </div>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={2000} className="w-full rounded-xl bg-hover px-3 py-2 text-[14px] outline-none focus:ring-2 focus:ring-accent/30 resize-none" aria-label={tr("Текст поздравления")} />
      <p className="text-[12px] text-faint mt-1">{tr("В ленте поздравление увидит вся команда и сможет присоединиться.")}</p>
    </Modal>
  )
}

export default CongratsModal
