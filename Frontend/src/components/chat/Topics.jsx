import { tr } from '../../lib/i18n.js'
// Темы в группе: полоса над лентой («Все», «Общее», темы) и окно создания/правки темы.
import { useState } from 'react'
import { api } from '../../lib/api'
import { Button, Modal, inputClass } from '../ui/kit'
import HScroll from '../ui/HScroll'
import Icon from '../ui/Icon'

const EMOJI = ['💬', '🚀', '📌', '🛠', '📈', '🎯', '📣', '🧾', '🤝', '❓', '🔥', '✅']

export const TopicBar = ({ topics, active, onPick, onCreate, onEdit }) => (
  <nav aria-label={tr("Темы группы")} className="border-t border-glass">
    <HScroll className="max-w-3xl mx-auto" innerClassName="items-center gap-1.5 px-2 sm:px-4 py-1.5" activeKey={active}>
      <Chip label={tr("Все")} emoji="🗂" active={active < 0} onClick={() => onPick(-1)} />
      {topics.map((t) => (
        <Chip
          key={t.id}
          label={t.title}
          emoji={t.emoji}
          unread={active === t.id ? 0 : t.unread}
          closed={t.closed}
          active={active === t.id}
          onClick={() => onPick(t.id)}
          onManage={t.can_manage && !t.general ? () => onEdit(t) : undefined}
        />
      ))}
      <button type="button" onClick={onCreate} className="shrink-0 h-8 px-2.5 rounded-full text-[13px] font-semibold text-accent-ink hover:bg-accent-soft inline-flex items-center gap-1 cursor-pointer" aria-label={tr("Новая тема")}>
        <Icon name="plus" className="w-4 h-4" /> {tr("Тема")}
      </button>
    </HScroll>
  </nav>
)

const Chip = ({ label, emoji, unread = 0, closed, active, onClick, onManage }) => (
  <span data-active={active ? 'true' : undefined} className={`shrink-0 inline-flex items-center h-8 rounded-full text-[13px] font-semibold transition ${active ? 'bg-select text-select-fg' : 'bg-hover text-fg hover:bg-line/60'}`}>
    <button
      type="button"
      onClick={onClick}
      onContextMenu={(e) => {
        if (!onManage) return
        e.preventDefault()
        onManage()
      }}
      aria-pressed={active}
      className="h-full pl-2.5 pr-2.5 inline-flex items-center gap-1.5 cursor-pointer max-w-[46vw] sm:max-w-[220px]"
    >
      <span aria-hidden="true">{emoji}</span>
      <span className="truncate">{label}</span>
      {closed && <Icon name="lock" className="w-3 h-3 opacity-70" aria-label={tr("закрыта")} />}
      {unread > 0 && <span className={`min-w-5 h-5 px-1 rounded-full text-[11px] grid place-items-center ${active ? 'bg-white/25' : 'bg-accent text-accent-fg'}`}>{unread > 99 ? '99+' : unread}</span>}
    </button>
    {onManage && active && (
      <button type="button" onClick={onManage} className="h-full pr-2 -ml-1 cursor-pointer opacity-80 hover:opacity-100" aria-label={tr("Настроить тему «{value0}»", { value0: label })}>
        <Icon name="more" className="w-4 h-4" />
      </button>
    )}
  </span>
)

// topic = null — новая тема; иначе правка существующей.
export const TopicModal = ({ open, chatId, topic, isAdmin, onClose, onSaved, onError }) => (
  <Modal open={open} onClose={onClose} title={topic ? tr("Тема") : tr("Новая тема")}>
    {open && <TopicForm key={topic?.id || 'new'} chatId={chatId} topic={topic} isAdmin={isAdmin} onClose={onClose} onSaved={onSaved} onError={onError} />}
  </Modal>
)

const TopicForm = ({ chatId, topic, isAdmin, onClose, onSaved, onError }) => {
  const [title, setTitle] = useState(topic?.title || '')
  const [emoji, setEmoji] = useState(topic?.emoji && topic.emoji !== '#' ? topic.emoji : '💬')
  const [busy, setBusy] = useState(false)

  const run = async (fn) => {
    setBusy(true)
    try {
      const r = await fn()
      onSaved(r)
      onClose()
    } catch (e) {
      onError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    run(() =>
      topic
        ? api.patch(`/api/chats/${chatId}/topics/${topic.id}`, { title: title.trim(), emoji })
        : api.post(`/api/chats/${chatId}/topics`, { title: title.trim(), emoji }),
    )

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (title.trim()) save()
      }}
      className="space-y-4"
    >
      <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder={tr("Например: Релиз 2.0")} aria-label={tr("Название темы")} autoFocus />
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={tr("Значок темы")}>
        {EMOJI.map((e) => (
          <button key={e} type="button" role="radio" aria-checked={emoji === e} onClick={() => setEmoji(e)} className={`w-10 h-10 rounded-xl text-xl cursor-pointer ${emoji === e ? 'bg-accent-soft ring-2 ring-accent' : 'hover:bg-hover'}`}>
            {e}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" loading={busy} disabled={!title.trim()}>{topic ? tr("Сохранить") : tr("Создать тему")}</Button>
        {topic && (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => run(() => api.patch(`/api/chats/${chatId}/topics/${topic.id}`, { closed: !topic.closed }))}>
            {topic.closed ? tr("Открыть тему") : tr("Закрыть тему")}
          </Button>
        )}
        {topic && isAdmin && (
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() => window.confirm(tr("Удалить тему «{value0}»? Сообщения перейдут в «Общее».", { value0: topic.title })) && run(() => api.del(`/api/chats/${chatId}/topics/${topic.id}`))}
          >
            {tr("Удалить")}
          </Button>
        )}
      </div>
    </form>
  )
}
