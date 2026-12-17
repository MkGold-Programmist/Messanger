import { tr } from '../../lib/i18n.js'
import { useState } from 'react'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { addDays, fromLocalInput, toLocalInput, workChanged } from '../../lib/work'
import { Button, Field, inputClass, Modal, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import { PeopleField } from './ui'

const at = (days, h) => {
  const d = addDays(new Date(), days)
  d.setHours(h, 0, 0, 0)
  return d.toISOString()
}

const PRESETS = () => {
  const fri = new Date()
  fri.setDate(fri.getDate() + ((5 - fri.getDay() + 7) % 7 || 7))
  fri.setHours(18, 0, 0, 0)
  return [
    { label: tr('Сегодня'), value: at(0, 18) },
    { label: tr('Завтра'), value: at(1, 18) },
    { label: tr('До пятницы'), value: fri.toISOString() },
    { label: tr('Через неделю'), value: at(7, 18) },
  ]
}

/**
 * Создание и редактирование задачи.
 * initial: { title, description, responsible, source_message_id, project_chat_id, deal_id, sourceLabel }
 */
const TaskForm = ({ open, onClose, initial = {}, task = null, onSaved }) => {
  const { user, toast } = useApp()
  const editing = !!task
  const [title, setTitle] = useState(task?.title || initial.title || '')
  const [description, setDescription] = useState(task?.description ?? initial.description ?? '')
  const [responsible, setResponsible] = useState(task?.responsible || initial.responsible || user)
  const [accomplices, setAccomplices] = useState(task?.accomplices || [])
  const [auditors, setAuditors] = useState(task?.auditors || [])
  const [deadline, setDeadline] = useState(toLocalInput(task?.deadline || initial.deadline))
  const [high, setHigh] = useState(task?.high_priority || false)
  const [review, setReview] = useState(task?.require_review || false)
  const [checklist, setChecklist] = useState([])
  const [checkText, setCheckText] = useState('')
  const [more, setMore] = useState(editing)
  const [busy, setBusy] = useState(false)
  const [presets] = useState(PRESETS)

  const addCheck = () => {
    const t = checkText.trim()
    if (!t) return
    setChecklist((l) => [...l, t])
    setCheckText('')
  }

  const save = async () => {
    if (!title.trim()) return toast(tr("Назовите задачу"), 'error')
    setBusy(true)
    const body = {
      title: title.trim(),
      description: description.trim() || null,
      responsible_id: responsible.id,
      accomplice_ids: accomplices.map((u) => u.id),
      auditor_ids: auditors.map((u) => u.id),
      high_priority: high,
      require_review: review,
    }
    try {
      let saved
      if (editing) {
        saved = await api.patch(`/api/tasks/${task.id}`, { ...body, deadline: fromLocalInput(deadline), clear_deadline: !deadline })
      } else {
        const pending = checkText.trim() ? [...checklist, checkText.trim()] : checklist
        saved = await api.post('/api/tasks', {
          ...body,
          deadline: fromLocalInput(deadline),
          checklist: pending,
          source_message_id: initial.source_message_id || null,
          project_chat_id: initial.project_chat_id || null,
          deal_id: initial.deal_id || null,
        })
        toast(responsible.id === user.id ? tr("Задача создана") : tr("Задача поставлена: {value0}", { value0: responsible.display_name }))
      }
      workChanged()
      onSaved?.(saved)
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={editing ? tr("Редактировать задачу") : tr("Новая задача")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button onClick={save} loading={busy}>{editing ? tr("Сохранить") : tr("Поставить задачу")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {initial.sourceLabel && (
          <p className="flex items-center gap-2 text-[13px] text-muted bg-raised rounded-xl px-3 py-2">
            <Icon name="chat" className="w-4 h-4 shrink-0" />
            <span className="truncate">{initial.sourceLabel}</span>
          </p>
        )}
        <input
          className={`${inputClass} !h-12 text-[17px] font-semibold`}
          placeholder={tr("Что нужно сделать?")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && save()}
          maxLength={250}
          autoFocus
          aria-label={tr("Название задачи")}
        />
        <textarea
          className={`${inputClass} !h-auto min-h-24 py-2.5 resize-y`}
          placeholder={tr("Описание, ссылки, детали")}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={8000}
          aria-label={tr("Описание")}
        />
        <PeopleField label={tr("Исполнитель")} single value={responsible} onChange={setResponsible} />
        <div>
          <span className="block text-[13px] font-semibold text-muted mb-1.5">{tr("Крайний срок")}</span>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setDeadline(toLocalInput(p.value))}
                className={`h-8 px-3 rounded-full text-[13px] font-semibold border cursor-pointer ${
                  deadline === toLocalInput(p.value) ? 'bg-select text-select-fg border-select' : 'border-line hover:bg-hover'
                }`}
              >
                {p.label}
              </button>
            ))}
            {deadline && (
              <button type="button" onClick={() => setDeadline('')} className="h-8 px-3 rounded-full text-[13px] text-muted hover:text-danger cursor-pointer">
                {tr("Без срока")}
              </button>
            )}
          </div>
          <input type="datetime-local" className={inputClass} value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label={tr("Крайний срок")} />
        </div>
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <span>
            <span className="block font-semibold text-[15px]">{tr("🔥 Важная задача")}</span>
            <span className="block text-[13px] text-muted">{tr("Поднимается наверх списка у исполнителя")}</span>
          </span>
          <Toggle checked={high} onChange={setHigh} />
        </label>

        {!more ? (
          <button type="button" onClick={() => setMore(true)} className="text-[14px] font-semibold text-accent-ink cursor-pointer">
            {tr("+ Соисполнители, наблюдатели, чек-лист, контроль")}
          </button>
        ) : (
          <>
            <PeopleField label={tr("Соисполнители")} value={accomplices} onChange={setAccomplices} exclude={[responsible?.id]} />
            <PeopleField label={tr("Наблюдатели")} value={auditors} onChange={setAuditors} />
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span>
                <span className="block font-semibold text-[15px]">{tr("Принять работу после завершения")}</span>
                <span className="block text-[13px] text-muted">{tr("Задача закроется только после вашей проверки")}</span>
              </span>
              <Toggle checked={review} onChange={setReview} />
            </label>
            {!editing && (
              <Field label={tr("Чек-лист")}>
                <ul className="space-y-1 mb-2">
                  {checklist.map((c, i) => (
                    <li key={i} className="flex items-center gap-2 text-[14px] bg-raised rounded-lg px-2.5 py-1.5">
                      <span className="w-4 h-4 rounded border-2 border-line shrink-0" />
                      <span className="flex-1 truncate">{c}</span>
                      <button type="button" className="text-faint hover:text-danger cursor-pointer" onClick={() => setChecklist((l) => l.filter((_, j) => j !== i))} aria-label={tr("Удалить пункт")}>
                        <Icon name="x" className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <input
                    className={inputClass}
                    placeholder={tr("Пункт чек-листа и Enter")}
                    value={checkText}
                    onChange={(e) => setCheckText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addCheck()
                      }
                    }}
                    maxLength={300}
                  />
                  <Button variant="soft" onClick={addCheck} type="button">
                    <Icon name="plus" className="w-4 h-4" />
                  </Button>
                </div>
              </Field>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

export default TaskForm
