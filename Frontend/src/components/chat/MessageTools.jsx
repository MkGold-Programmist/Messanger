import { tr } from '../../lib/i18n.js'
import TabArt from '../ui/TabArt'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { dayLabel, timeHM } from '../../lib/format'
import { AI_LANGS } from '../../lib/extras'
import { Button, Modal, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'

const TaskForm = lazy(() => import('../work/TaskForm'))

// ---------- История правок ----------
export const HistoryModal = ({ messageId, onClose }) => {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!messageId) return
    let alive = true
    setData(null)
    setError('')
    api
      .get(`/api/messages/${messageId}/history`)
      .then((d) => alive && setData(d.versions))
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [messageId])
  return (
    <Modal open={!!messageId} onClose={onClose} title={tr("История изменений")} wide>
      {error ? (
        <p className="text-danger text-[14px]">{error}</p>
      ) : !data ? (
        <div className="py-6 grid place-items-center"><Spinner /></div>
      ) : (
        <ol className="relative border-l-2 border-line ml-2 space-y-4 py-1">
          {[...data].reverse().map((v, i) => (
            <li key={i} className="pl-4 relative">
              <span className={`absolute -left-[7px] top-1 w-3 h-3 rounded-full border-2 border-panel ${v.current ? 'bg-accent' : 'bg-faint'}`} />
              <p className="text-[12px] font-semibold text-muted mb-1">
                {v.current ? tr("Сейчас") : i === data.length - 1 ? tr("Исходный текст") : tr("Версия")} · {dayLabel(v.at)}, {timeHM(v.at)}
              </p>
              <p className={`text-[14px] whitespace-pre-wrap break-words rounded-xl px-3 py-2 ${v.current ? 'bg-accent-soft' : 'bg-hover'}`}>{v.text || '—'}</p>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  )
}

// ---------- Цитата фрагмента ----------
export const QuoteModal = ({ message, onClose, onQuote }) => {
  const ref = useRef(null)
  const [sel, setSel] = useState('')
  const text = message?.text || ''
  const read = () => {
    const el = ref.current
    if (!el) return
    setSel(el.value.slice(el.selectionStart, el.selectionEnd).trim())
  }
  // На телефонах выделение меняется маркерами без клавиш и кликов — слушаем сам документ.
  useEffect(() => {
    if (!message) return
    const onChange = () => document.activeElement === ref.current && read()
    document.addEventListener('selectionchange', onChange)
    return () => document.removeEventListener('selectionchange', onChange)
  }, [message])
  return (
    <Modal
      open={!!message}
      onClose={onClose}
      title={tr("Цитировать фрагмент")}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button disabled={!sel} onClick={() => onQuote(message, sel.slice(0, 600))}>{tr("Цитировать")}</Button>
        </>
      }
    >
      <p className="text-[13px] text-muted mb-2">{tr("Выделите нужную часть текста — она попадёт в ответ как цитата.")}</p>
      <textarea
        ref={ref}
        readOnly
        value={text}
        onSelect={read}
        onMouseUp={read}
        onKeyUp={read}
        onTouchEnd={() => setTimeout(read, 50)}
        rows={Math.min(12, Math.max(4, text.split('\n').length + 1))}
        className="w-full rounded-xl bg-hover px-3 py-2 text-[14px] leading-relaxed outline-none focus:ring-2 focus:ring-accent/30 resize-none selection:bg-accent/30"
      />
      {sel && (
        <blockquote className="mt-3 border-l-[3px] border-accent pl-3 text-[13.5px] text-muted line-clamp-4 whitespace-pre-wrap">«{sel.slice(0, 600)}»</blockquote>
      )}
      {sel.length > 600 && <p className="text-[12px] text-faint mt-1">{tr("Цитата будет сокращена до 600 символов")}</p>}
    </Modal>
  )
}

// ---------- Перевод ----------
export const LangPicker = ({ open, onClose, onPick }) => (
  <Modal open={open} onClose={onClose} title={tr("Перевести на…")}>
    <div className="grid grid-cols-2 gap-1.5">
      {AI_LANGS.map(([code, label]) => (
        <button key={code} type="button" onClick={() => onPick(code)} className="h-11 rounded-xl bg-hover hover:bg-accent-soft hover:text-accent-ink font-semibold text-[14px] cursor-pointer transition">
          {label}
        </button>
      ))}
    </div>
  </Modal>
)

// ---------- ИИ-помощник по чату ----------
const SCOPES = [
  ['unread', 'Непрочитанное'],
  ['day', 'За сутки'],
  ['recent', 'Последние 200'],
]

const toDeadline = (d) => {
  if (!d) return undefined
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T18:00` : d
}

export const AiModal = ({ open, chat, onClose, onInsert, toast }) => {
  const [tab, setTab] = useState('summary')
  const [scope, setScope] = useState('unread')
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState(null)
  const [tasks, setTasks] = useState(null)
  const [created, setCreated] = useState({})
  const [taskDraft, setTaskDraft] = useState(null)
  const [instruction, setInstruction] = useState('')
  const [draft, setDraft] = useState('')

  const run = async (fn) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const doSummary = () =>
    run(async () => {
      setSummary(null)
      setSummary(await api.post(`/api/ai/chats/${chat.id}/summary`, { scope }))
    })
  const doTasks = () =>
    run(async () => {
      setTasks(null)
      setCreated({})
      setTasks((await api.post(`/api/ai/chats/${chat.id}/tasks`)).tasks)
    })
  const doDraft = () =>
    run(async () => {
      setDraft((await api.post(`/api/ai/chats/${chat.id}/draft`, { instruction: instruction.trim() || null })).text)
    })

  const tabs = [
    ['summary', 'Кратко о чате', 'list'],
    ['tasks', 'Задачи', 'tasks'],
    ['draft', 'Черновик ответа', 'edit'],
  ]

  return (
    <>
      <Modal open={open && !taskDraft} onClose={onClose} title={tr("ИИ-помощник")} wide>
        <div className="flex gap-1 p-1 rounded-xl bg-hover mb-3" role="tablist">
          {tabs.map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`flex-1 h-9 rounded-lg text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${tab === id ? 'bg-panel shadow-sm text-fg' : 'text-muted hover:text-fg'}`}
            >
              <TabArt name={icon} className="size-5 hidden sm:block" />
              {label}
            </button>
          ))}
        </div>

        {tab === 'summary' && (
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {SCOPES.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setScope(id)}
                  className={`h-8 px-3 rounded-full text-[13px] font-semibold cursor-pointer border ${scope === id ? 'bg-select text-select-fg border-select' : 'border-line text-muted hover:text-fg'}`}
                >
                  {label}
                </button>
              ))}
              <Button className="ml-auto" loading={busy} onClick={doSummary}>{tr("Пересказать")}</Button>
            </div>
            {busy && !summary ? (
              <AiWaiting />
            ) : summary ? (
              <div className="rounded-xl bg-hover px-4 py-3">
                <p className="text-[14px] leading-relaxed whitespace-pre-wrap">{summary.summary}</p>
                <p className="text-[11.5px] text-faint mt-2">{tr("По")} {summary.messages} {tr("сообщениям · проверьте важное в самой переписке")}</p>
              </div>
            ) : (
              <p className="text-[13.5px] text-muted">{tr("Короткий пересказ: о чём договорились, что решили, какие вопросы остались открытыми.")}</p>
            )}
          </div>
        )}

        {tab === 'tasks' && (
          <div>
            <div className="flex items-center gap-2 mb-3">
              <p className="flex-1 text-[13.5px] text-muted">{tr("Найду в переписке поручения и договорённости — их можно сразу поставить задачами.")}</p>
              <Button loading={busy} onClick={doTasks}>{tr("Найти")}</Button>
            </div>
            {busy && !tasks ? (
              <AiWaiting />
            ) : tasks && !tasks.length ? (
              <p className="text-[14px] text-muted py-3 text-center">{tr("Поручений в последних сообщениях не нашлось")}</p>
            ) : (
              tasks && (
                <ul className="space-y-2">
                  {tasks.map((t, i) => (
                    <li key={i} className="rounded-xl border border-line px-3 py-2.5 flex items-start gap-3">
                      <span className="flex-1 min-w-0">
                        <span className="block font-semibold text-[14px]">{t.title}</span>
                        {t.description && <span className="block text-[13px] text-muted line-clamp-2">{t.description}</span>}
                        <span className="block text-[12px] text-faint mt-0.5">
                          {t.responsible ? `→ ${t.responsible.display_name}` : tr("Исполнитель не указан")}
                          {t.deadline ? tr(" · до {value0}", { value0: t.deadline.replace('T', ' ') }) : ''}
                        </span>
                      </span>
                      {created[i] ? (
                        <span className="text-ok text-[13px] font-semibold inline-flex items-center gap-1 shrink-0"><Icon name="check" className="w-4 h-4" />{tr("Создана")}</span>
                      ) : (
                        <Button variant="soft" className="shrink-0" onClick={() => setTaskDraft({ i, t })}>{tr("Поставить")}</Button>
                      )}
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        )}

        {tab === 'draft' && (
          <div>
            <label className="block text-[13px] font-semibold text-muted mb-1.5" htmlFor="ai-instr">{tr("Что ответить? (необязательно)")}</label>
            <div className="flex gap-2 mb-3">
              <input
                id="ai-instr"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !busy && doDraft()}
                maxLength={500}
                placeholder={tr("Например: вежливо согласиться и предложить пятницу")}
                className="flex-1 h-10 px-3 rounded-xl bg-hover outline-none focus:ring-2 focus:ring-accent/30 text-[14px]"
              />
              <Button loading={busy} onClick={doDraft}>{tr("Написать")}</Button>
            </div>
            {busy && !draft ? (
              <AiWaiting />
            ) : draft ? (
              <>
                <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} className="w-full rounded-xl bg-hover px-3 py-2 text-[14px] leading-relaxed outline-none focus:ring-2 focus:ring-accent/30 resize-y" />
                <div className="flex justify-end gap-2 mt-2">
                  <Button variant="ghost" onClick={doDraft} disabled={busy}>{tr("Ещё вариант")}</Button>
                  <Button onClick={() => { onInsert(draft); onClose() }}>{tr("Вставить в поле ввода")}</Button>
                </div>
              </>
            ) : (
              <p className="text-[13.5px] text-muted">{tr("Предложу ответ на последние сообщения. Перед отправкой его можно поправить.")}</p>
            )}
          </div>
        )}
        <p className="text-[11px] text-faint mt-4 flex items-center gap-1">
          <Icon name="shield" className="w-3.5 h-3.5" /> {tr("Секретные чаты и конфиденциальные сообщения помощнику не передаются")}
        </p>
      </Modal>
      {taskDraft && (
        <Suspense fallback={null}>
        <TaskForm
          open
          onClose={() => setTaskDraft(null)}
          onSaved={() => setCreated((c) => ({ ...c, [taskDraft.i]: true }))}
          initial={{
            title: taskDraft.t.title,
            description: taskDraft.t.description,
            responsible: taskDraft.t.responsible || undefined,
            deadline: toDeadline(taskDraft.t.deadline),
            project_chat_id: chat?.type === 'group' ? chat.id : null,
            sourceLabel: `ИИ-помощник · «${chat?.title || 'чат'}»`,
          }}
        />
        </Suspense>
      )}
    </>
  )
}

const AiWaiting = () => (
  <div className="py-6 flex flex-col items-center gap-2 text-muted text-[13px]">
    <Spinner />
    {tr("Думаю над перепиской…")}
  </div>
)
