import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { listTime, scheduleLabel, schedulePresets } from '../../lib/format'
import { Button, Empty, Field, IconButton, inputClass, Modal, Spinner, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'

// Создание опроса.
export const PollModal = ({ open, onClose, onCreate }) => {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [multiple, setMultiple] = useState(false)
  const [anonymous, setAnonymous] = useState(false)
  const [busy, setBusy] = useState(false)

  const filled = options.map((o) => o.trim()).filter(Boolean)
  const valid = question.trim() && filled.length >= 2

  const setOption = (i, v) => {
    const next = options.map((o, j) => (j === i ? v : o))
    // Новое пустое поле появляется само, как в Telegram.
    if (i === next.length - 1 && v.trim() && next.length < 10) next.push('')
    setOptions(next)
  }

  const create = async () => {
    setBusy(true)
    try {
      await onCreate({ question: question.trim(), options: filled, multiple, anonymous })
      setQuestion('')
      setOptions(['', ''])
      setMultiple(false)
      setAnonymous(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Новый опрос"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Отмена</Button>
          <Button onClick={create} loading={busy} disabled={!valid}>Создать опрос</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Вопрос">
          <input className={inputClass} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Когда удобно провести планёрку?" autoFocus maxLength={300} />
        </Field>
        <div>
          <span className="block text-[13px] font-semibold text-muted mb-1.5">Варианты ответа</span>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex gap-2">
                <input
                  className={inputClass}
                  value={o}
                  onChange={(e) => setOption(i, e.target.value)}
                  placeholder={`Вариант ${i + 1}`}
                  maxLength={100}
                />
                {options.length > 2 && (
                  <IconButton icon="x" label="Удалить вариант" onClick={() => setOptions(options.filter((_, j) => j !== i))} className="h-11 w-11" />
                )}
              </div>
            ))}
          </div>
          <p className="text-xs text-faint mt-1.5">До 10 вариантов.</p>
        </div>
        <div className="divide-y divide-line border-y border-line">
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">Анонимное голосование</span>
              <span className="block text-[13px] text-muted">Никто не увидит, кто как ответил</span>
            </span>
            <Toggle checked={anonymous} onChange={setAnonymous} />
          </label>
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">Несколько ответов</span>
              <span className="block text-[13px] text-muted">Можно выбрать больше одного варианта</span>
            </span>
            <Toggle checked={multiple} onChange={setMultiple} />
          </label>
        </div>
      </div>
    </Modal>
  )
}

// Создание чек-листа: заголовок, пункты (новое поле появляется само), права участников.
export const ChecklistModal = ({ open, onClose, onCreate }) => {
  const [title, setTitle] = useState('')
  const [items, setItems] = useState(['', ''])
  const [othersMark, setOthersMark] = useState(true)
  const [othersAdd, setOthersAdd] = useState(false)
  const [busy, setBusy] = useState(false)

  const filled = items.map((o) => o.trim()).filter(Boolean)
  const valid = title.trim() && filled.length >= 1

  const setItem = (i, v) => {
    const next = items.map((o, j) => (j === i ? v : o))
    if (i === next.length - 1 && v.trim() && next.length < 50) next.push('')
    setItems(next)
  }

  // Вставка списка из заметок: каждая строка — отдельный пункт.
  const paste = (i, e) => {
    const lines = e.clipboardData.getData('text').split(/\r?\n/).map((l) => l.replace(/^\s*([-*•]|\d+[.)]|\[[ x]\])\s*/i, '').trim()).filter(Boolean)
    if (lines.length < 2) return
    e.preventDefault()
    const next = [...items.slice(0, i), ...lines, ...items.slice(i + 1).filter((o) => o.trim())].slice(0, 50)
    if (next.length < 50) next.push('')
    setItems(next)
  }

  const create = async () => {
    setBusy(true)
    try {
      await onCreate({ title: title.trim(), items: filled, others_mark: othersMark, others_add: othersAdd })
      setTitle('')
      setItems(['', ''])
      setOthersMark(true)
      setOthersAdd(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Новый чек-лист"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Отмена</Button>
          <Button onClick={create} loading={busy} disabled={!valid}>Создать чек-лист</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Заголовок">
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Подготовка к релизу" autoFocus maxLength={300} />
        </Field>
        <div>
          <span className="block text-[13px] font-semibold text-muted mb-1.5">Пункты</span>
          <div className="space-y-2">
            {items.map((o, i) => (
              <div key={i} className="flex gap-2 items-center">
                <span className="w-[18px] h-[18px] shrink-0 rounded-md border-2 border-faint" aria-hidden="true" />
                <input
                  className={inputClass}
                  value={o}
                  onChange={(e) => setItem(i, e.target.value)}
                  onPaste={(e) => paste(i, e)}
                  placeholder={`Пункт ${i + 1}`}
                  maxLength={200}
                />
                {items.length > 1 && o && (
                  <IconButton icon="x" label="Удалить пункт" onClick={() => setItems(items.filter((_, j) => j !== i))} className="h-11 w-11" />
                )}
              </div>
            ))}
          </div>
          <p className="text-xs text-faint mt-1.5">До 50 пунктов. Можно вставить готовый список — каждая строка станет пунктом.</p>
        </div>
        <div className="divide-y divide-line border-y border-line">
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">Другие могут отмечать</span>
              <span className="block text-[13px] text-muted">Все увидят, кто и когда выполнил пункт</span>
            </span>
            <Toggle checked={othersMark} onChange={setOthersMark} />
          </label>
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">Другие могут добавлять пункты</span>
              <span className="block text-[13px] text-muted">Удобно для общих списков дел</span>
            </span>
            <Toggle checked={othersAdd} onChange={setOthersAdd} />
          </label>
        </div>
      </div>
    </Modal>
  )
}

// Мои отложенные сообщения в чате.
export const ScheduledModal = ({ open, chatId, onClose, onChanged, toast }) => {
  const [items, setItems] = useState(null)

  const load = () => api.get(`/api/chats/${chatId}/scheduled`).then(setItems).catch(() => setItems([]))
  useEffect(() => {
    if (open) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chatId])

  const act = async (fn, msg) => {
    try {
      await fn()
      toast(msg)
      await load()
      onChanged()
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Отложенные сообщения">
      {!items ? (
        <div className="py-8 grid place-items-center"><Spinner /></div>
      ) : items.length === 0 ? (
        <Empty icon="timer" title="Ничего не запланировано" text="Удерживайте кнопку отправки или нажмите на неё правой кнопкой мыши, чтобы отправить сообщение позже." />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((m) => (
            <li key={m.id} className="py-3">
              <p className="text-[12.5px] font-semibold text-accent-ink flex items-center gap-1">
                <Icon name="timer" className="w-3.5 h-3.5" /> {scheduleLabel(m.scheduled_at)}
              </p>
              <p className="text-[14.5px] mt-1 line-clamp-3 whitespace-pre-wrap">{m.text || m.file?.name || 'Вложение'}</p>
              <div className="flex gap-2 mt-2">
                <Button variant="soft" className="h-8 text-[13px]" onClick={() => act(() => api.post(`/api/messages/${m.id}/send-now`), 'Отправлено')}>
                  <Icon name="send" className="w-4 h-4" /> Отправить сейчас
                </Button>
                <Button variant="danger" className="h-8 text-[13px]" onClick={() => act(() => api.del(`/api/messages/${m.id}`), 'Отменено')}>
                  Отменить
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

// Поиск по сообщениям внутри открытого чата.
export const ChatSearchBar = ({ chatId, onClose, onJump, initialQuery = '' }) => {
  const [q, setQ] = useState(initialQuery)
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const term = q.trim()
    if (!term) {
      setResults(null)
      return
    }
    let alive = true
    setLoading(true)
    const t = setTimeout(() => {
      api
        .get('/api/search', { q: term, chat_id: chatId })
        .then((r) => alive && setResults(r.messages))
        .catch(() => alive && setResults([]))
        .finally(() => alive && setLoading(false))
    }, 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, chatId])

  return (
    <div className="absolute inset-x-0 top-0 z-30 bg-panel border-b border-line shadow-[var(--shadow)] animate-fade safe-top">
      <div className="h-14 sm:h-16 flex items-center gap-2 px-2 sm:px-3">
        <IconButton icon="back" label="Закрыть поиск" onClick={onClose} />
        <div className="relative flex-1">
          <Icon name="search" className="w-[18px] h-[18px] absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && onClose()}
            placeholder="Поиск в этом чате"
            className="w-full h-10 pl-10 pr-3 rounded-full bg-raised border border-transparent focus:border-accent outline-none text-[15px]"
          />
        </div>
        {loading && <Spinner className="w-5 h-5" />}
      </div>
      {results && (
        <div className="max-h-[50dvh] overflow-y-auto border-t border-line">
          {results.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted text-center">Ничего не найдено</p>
          ) : (
            <>
              <p className="px-5 pt-2 pb-1 text-[12.5px] text-muted">Найдено: {results.length}</p>
              {results.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => { onJump(m.id); onClose() }}
                  className="w-full text-left px-5 py-2.5 hover:bg-hover cursor-pointer"
                >
                  <span className="flex gap-2 text-[13px]">
                    <b className="flex-1 truncate">{m.sender_name || 'Система'}</b>
                    <span className="text-muted">{listTime(m.created_at)}</span>
                  </span>
                  <span className="block text-[14px] text-muted truncate">{m.text.replace(/\*\*|~~|```|`/g, '')}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// «Напомнить»: копия сообщения придёт в «Избранное» в выбранное время.
export const RemindModal = ({ message, onClose, toast }) => {
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const set = async (when) => {
    setBusy(true)
    try {
      const r = await api.post(`/api/messages/${message.id}/remind`, { at: when.toISOString() })
      toast(`Напомним ${scheduleLabel(r.at)} в «Избранном»`)
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open={!!message} onClose={onClose} title="Напомнить о сообщении">
      {message && (
        <p className="text-[14px] text-muted mb-3 line-clamp-2 border-l-2 border-accent pl-2.5">{message.text || message.file?.name}</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {schedulePresets().map((p) => (
          <Button key={p.label} variant="soft" disabled={busy} onClick={() => set(p.value)}>
            {p.label}
          </Button>
        ))}
      </div>
      <div className="flex gap-2 mt-3">
        <input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} className={inputClass} aria-label="Своё время" />
        <Button disabled={!custom || busy} onClick={() => set(new Date(custom))}>Ок</Button>
      </div>
    </Modal>
  )
}
