import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { listTime, plural } from '../../lib/format'
import { localDayRange } from '../../lib/messageSearch'
import { IconButton, Spinner } from '../ui/kit'
import HScroll from '../ui/HScroll'
import Icon from '../ui/Icon'
import TabArt from '../ui/TabArt'

const filters = [
  ['all', 'Все', 'grid'],
  ['popular', 'Топ недели', 'star'],
  ['replies', 'Ответы мне', 'reply'],
  ['reacted', 'Мои реакции', 'heart'],
  ['media', 'Фото и видео', 'image'],
  ['files', 'Вложения', 'file'],
  ['audio', 'Аудио', 'mic'],
  ['poll', 'Опросы', 'chart'],
  ['checklist', 'Чек-листы', 'tasks'],
]

function Results({ chatId, term, category, sender, day, open }) {
  const [items, setItems] = useState([])
  const [before, setBefore] = useState()
  const [next, setNext] = useState(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setBusy(true)
    setError('')
    const timer = setTimeout(async () => {
      try {
        const data = await api.post(`/api/chats/${chatId}/find`, {
          q: term || undefined, category, sender_id: sender || undefined, before_id: before, ...localDayRange(day),
        }, { signal })
        if (signal.aborted) return
        setItems((list) => before ? list.concat(data.messages) : data.messages)
        setNext(data.before_id)
      } catch (e) {
        if (!signal.aborted) setError(e.message || tr("Не удалось выполнить поиск"))
      } finally {
        if (!signal.aborted) setBusy(false)
      }
    }, term && !before ? 250 : 0)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [chatId, term, category, sender, day, before, retry])

  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain border-t border-line p-2" aria-busy={busy}>
      {category === 'popular' && (
        <p className="px-2 pb-2 text-[13px] text-muted">{tr("За последние 7 дней · по числу людей, оставивших реакцию")}</p>
      )}
      {items.map((m, i) => (
        <button key={m.id} type="button" onClick={() => open(m.id)} className="flex items-center gap-3 w-full text-left px-3 py-2.5 hover:bg-hover cursor-pointer rounded-2xl">
          {m.fans != null && <span className="text-sm text-accent-ink font-bold tabular-nums w-5 text-center">{i+1}</span>}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-[13px]">
              <b className="flex-1 truncate">{m.sender_name || tr("Удалённый аккаунт")}</b>
              <span className="text-muted">{listTime(m.created_at)}</span>
            </span>
            <span className="block text-[14px] text-muted truncate">{m.text.replace(/\*\*|~~|`/g, '')}</span>
          </span>
          {m.fans != null && (
            <span aria-label={m.fans + ' ' + plural(m.fans, 'человек', 'человека', 'человек')} className="inline-flex gap-1.5 items-center text-accent-ink text-[13px] font-semibold bg-accent-soft rounded-full py-1 px-2">
              <TabArt name="users" className="size-4" />{m.fans}
            </span>
          )}
        </button>
      ))}
      <div role="status" className="flex items-center justify-center text-sm text-muted text-center">
        {busy ? <Spinner className="size-5 my-2" /> : error ? (
          <div className="py-3">{error} <button className="text-accent-ink cursor-pointer" onClick={() => setRetry(retry + 1)}>{tr("Повторить")}</button></div>
        ) : next ? (
          <button type="button" onClick={() => setBefore(next)} className="font-semibold text-accent-ink cursor-pointer py-3">
            {items.length ? tr("Показать ещё") : tr("Искать в более ранних сообщениях")}
          </button>
        ) : items.length === 0 && <p className="py-4">{tr("Ничего не найдено")}</p>}
      </div>
    </div>
  )
}

const control = 'min-w-0 h-9 text-[13px] text-fg bg-raised rounded-xl px-2 cursor-pointer'
export default function ChatSearchBar({ chatId, members, group, saved, seed, onClose, onJump }) {
  const [query, setQuery] = useState(seed.query || '')
  const [category, setCategory] = useState(seed.category || 'all')
  const [sender, setSender] = useState(seed.author?.id || '')
  const [day, setDay] = useState('')
  const term = query.trim()
  const active = term || category !== 'all' || sender || day
  const authors = seed.author && !members.some((m) => m.id === seed.author.id) ? [seed.author, ...members] : members
  const reset = () => {
    setQuery('')
    setSender('')
    setCategory('all')
    setDay('')
  }

  return (
    <div role="search" aria-label={tr("Поиск в переписке")} onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="absolute inset-x-0 top-0 z-30 flex flex-col max-h-[min(85dvh,660px)] bg-panel shadow-[var(--shadow)] border-b border-glass rounded-b-3xl animate-fade safe-top">
      <div className="shrink-0 section-head">
        <div className="h-14 sm:h-16 flex items-center gap-2 px-2 sm:px-3">
          <IconButton icon="back" label={tr("Закрыть поиск")} onClick={onClose} />
          <div className="relative flex-1 min-w-0">
            <Icon name="search" className="size-[18px] absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <input type="search" autoFocus={!seed.category && !seed.author} maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)}
              aria-label={tr("Поиск в этом чате")} placeholder={tr("Поиск в этом чате")}
              className="w-full h-10 pl-10 pr-3 rounded-full bg-raised border border-transparent focus:border-accent outline-none text-[16px]" />
          </div>
          {active && <button type="button" className="p-1 cursor-pointer text-accent-ink text-sm font-medium" onClick={reset}>{tr("Сбросить")}</button>}
        </div>
        <div className="px-3 pb-3">
          <HScroll label={tr("Фильтры сообщений")} role="tablist" activeKey={category} innerClassName="gap-1 py-1" pill>
            {filters.map(([id, title, icon]) => {
              if ((!group && id === 'popular') || (saved && id === 'replies')) return null
              return (
                <button key={id} role="tab" aria-selected={id === category} type="button" onClick={() => setCategory(id)}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full text-[13px] font-semibold text-muted cursor-pointer shrink-0 hover:bg-hover">
                  <TabArt name={icon} />{title}
                </button>
              )
            })}
          </HScroll>
          <div className="mt-1 flex gap-2">
            {!saved && (
              <select value={sender} aria-label={tr("Автор сообщения")} onChange={(e) => setSender(e.target.value)} className={control+' flex-1 max-w-64'}>
                <option value="">{tr("Все авторы")}</option>
                {authors.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
              </select>
            )}
            <input aria-label={tr("Дата сообщения")} type="date" value={day} onChange={(e) => setDay(e.target.value)} className={control+' w-[145px]'} />
          </div>
        </div>
      </div>
      {active && <Results key={JSON.stringify([chatId, term, category, sender, day])} chatId={chatId} term={term}
        category={category} sender={sender} day={day} open={(id) => { onClose(); onJump(id) }} />}
    </div>
  )
}
