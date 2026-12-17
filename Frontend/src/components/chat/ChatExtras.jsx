import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { scheduleLabel, schedulePresets } from '../../lib/format'
import { Button, Empty, Field, IconButton, inputClass, Modal, Spinner, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'

// Создание опроса.
export const PollModal = ({ open, onClose, onCreate }) => {
  const [question, setQuestion] = useState('')
  const [closesAt, setClosesAt] = useState('')
  const [deadlineError, setDeadlineError] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [multiple, setMultiple] = useState(false)
  const [anonymous, setAnonymous] = useState(false)
  const [busy, setBusy] = useState(false)

  const filled = options.map((o) => o.trim()).filter(Boolean)
  const duplicate = new Set(filled.map(o=>o.toLocaleLowerCase('ru'))).size !== filled.length
  const valid = question.trim() && filled.length >= 2 && !duplicate

  const setOption = (i, v) => {
    const next = options.map((o, j) => (j === i ? v : o))
    // Новое пустое поле появляется само, как в Telegram.
    if (i === next.length - 1 && v.trim() && next.length < 10) next.push('')
    setOptions(next)
  }

  const create = async () => {
    if (!valid || busy) return
    if (closesAt && !(Date.parse(closesAt) > Date.now())) {
      setDeadlineError('Выберите срок в будущем.')
      return
    }
    setDeadlineError('')
    setBusy(true)
    try {
      if (await onCreate({ question: question.trim(), options: filled, multiple, anonymous, closes_at: closesAt ? new Date(closesAt).toISOString() : null }) === false) return
      setQuestion('')
      setClosesAt('')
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
      title={tr("Новый опрос")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button onClick={create} loading={busy} disabled={!valid}>{tr("Создать опрос")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2"><Button variant="soft" onClick={()=>{setQuestion("Когда удобно провести встречу?");setOptions(["09:00","11:00","14:00","16:00",""]);setMultiple(true)}}>{tr("Время встречи")}</Button><Button variant="soft" onClick={()=>{setQuestion("Согласуем решение?");setOptions(["За","Против","Нужно обсудить",""]);setMultiple(false)}}>{tr("Решение команды")}</Button><Button variant="soft" onClick={()=>{setQuestion("Как вы оцениваете рабочую нагрузку на этой неделе?");setOptions(["Комфортная","Высокая","Нужна помощь",""]);setMultiple(false);setAnonymous(true)}}>{tr("Пульс команды")}</Button></div>
        <Field label={tr("Вопрос")}>
          <input className={inputClass} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={tr("Когда удобно провести планёрку?")} autoFocus maxLength={300} />
        </Field>
        <div>
          <span className="block text-[13px] font-semibold text-muted mb-1.5">{tr("Варианты ответа")}</span>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex gap-2">
                <input
                  className={inputClass}
                  value={o}
                  onChange={(e) => setOption(i, e.target.value)}
                  placeholder={tr("Вариант {value0}", { value0: i + 1 })}
                  maxLength={100}
                />
                {options.length > 2 && (
                  <IconButton icon="x" label={tr("Удалить вариант")} onClick={() => setOptions(options.filter((_, j) => j !== i))} className="h-11 w-11" />
                )}
              </div>
            ))}
          </div>
          <p className="text-xs text-faint mt-1.5">{tr("До 10 вариантов.")}</p>
          {duplicate && <p role="alert" className="text-xs text-danger mt-1">{tr("Варианты ответа должны отличаться.")}</p>}
          <button type="button" disabled={options.length>=10 || options.some(o=>!o.trim())} onClick={()=>setOptions(v=>[...v,''])} className="mt-2 text-sm font-semibold text-accent-ink disabled:opacity-40">{tr("+ Добавить вариант")}</button>
        </div>
        <Field label={tr("Завершить автоматически (необязательно)")}><input type="datetime-local" className={inputClass} value={closesAt} onChange={e=>{setClosesAt(e.target.value);setDeadlineError('')}}/></Field>
        {deadlineError && <p role="alert" className="text-xs text-danger">{deadlineError}</p>}
        <div className="divide-y divide-line border-y border-line">
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">{tr("Анонимное голосование")}</span>
              <span className="block text-[13px] text-muted">{tr("Никто не увидит, кто как ответил")}</span>
            </span>
            <Toggle checked={anonymous} onChange={setAnonymous} />
          </label>
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">{tr("Несколько ответов")}</span>
              <span className="block text-[13px] text-muted">{tr("Можно выбрать больше одного варианта")}</span>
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
      if (await onCreate({ title: title.trim(), items: filled, others_mark: othersMark, others_add: othersAdd }) === false) return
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
      title={tr("Новый чек-лист")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button onClick={create} loading={busy} disabled={!valid}>{tr("Создать чек-лист")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Заголовок")}>
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Подготовка к релизу")} autoFocus maxLength={300} />
        </Field>
        <div>
          <span className="block text-[13px] font-semibold text-muted mb-1.5">{tr("Пункты")}</span>
          <div className="space-y-2">
            {items.map((o, i) => (
              <div key={i} className="flex gap-2 items-center">
                <span className="w-[18px] h-[18px] shrink-0 rounded-md border-2 border-faint" aria-hidden="true" />
                <input
                  className={inputClass}
                  value={o}
                  onChange={(e) => setItem(i, e.target.value)}
                  onPaste={(e) => paste(i, e)}
                  placeholder={tr("Пункт {value0}", { value0: i + 1 })}
                  maxLength={200}
                />
                {items.length > 1 && o && (
                  <IconButton icon="x" label={tr("Удалить пункт")} onClick={() => setItems(items.filter((_, j) => j !== i))} className="h-11 w-11" />
                )}
              </div>
            ))}
          </div>
          <p className="text-xs text-faint mt-1.5">{tr("До 50 пунктов. Можно вставить готовый список — каждая строка станет пунктом.")}</p>
        </div>
        <div className="divide-y divide-line border-y border-line">
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">{tr("Другие могут отмечать")}</span>
              <span className="block text-[13px] text-muted">{tr("Все увидят, кто и когда выполнил пункт")}</span>
            </span>
            <Toggle checked={othersMark} onChange={setOthersMark} />
          </label>
          <label className="flex items-center gap-3 py-3 cursor-pointer">
            <span className="flex-1">
              <span className="block font-semibold text-[15px]">{tr("Другие могут добавлять пункты")}</span>
              <span className="block text-[13px] text-muted">{tr("Удобно для общих списков дел")}</span>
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
    <Modal open={open} onClose={onClose} title={tr("Отложенные сообщения")}>
      {!items ? (
        <div className="py-8 grid place-items-center"><Spinner /></div>
      ) : items.length === 0 ? (
        <Empty icon="timer" title={tr("Ничего не запланировано")} text={tr("Удерживайте кнопку отправки или нажмите на неё правой кнопкой мыши, чтобы отправить сообщение позже.")} />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((m) => (
            <li key={m.id} className="py-3">
              <p className="text-[12.5px] font-semibold text-accent-ink flex items-center gap-1">
                <Icon name="timer" className="w-3.5 h-3.5" /> {scheduleLabel(m.scheduled_at)}
              </p>
              <p className="text-[14.5px] mt-1 line-clamp-3 whitespace-pre-wrap">{m.text || m.file?.name || tr("Вложение")}</p>
              <div className="flex gap-2 mt-2">
                <Button variant="soft" className="h-8 text-[13px]" onClick={() => act(() => api.post(`/api/messages/${m.id}/send-now`), 'Отправлено')}>
                  <Icon name="send" className="w-4 h-4" /> {tr("Отправить сейчас")}
                </Button>
                <Button variant="danger" className="h-8 text-[13px]" onClick={() => act(() => api.del(`/api/messages/${m.id}`), 'Отменено')}>
                  {tr("Отменить")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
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
      toast(tr("Напомним {value0} в «Избранном»", { value0: scheduleLabel(r.at) }))
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open={!!message} onClose={onClose} title={tr("Напомнить о сообщении")}>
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
        <input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} className={inputClass} aria-label={tr("Своё время")} />
        <Button disabled={!custom || busy} onClick={() => set(new Date(custom))}>{tr("Ок")}</Button>
      </div>
    </Modal>
  )
}
