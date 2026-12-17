import { getLocale, tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { quickRepliesChanged } from '../../lib/extras'
import { Button, Field, IconButton, inputClass, Spinner, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import { getQuickReaction, QUICK_REACTIONS, setQuickReaction } from '../../lib/rich'

// День рождения: дата (год можно скрыть) — коллеги увидят праздник в ленте и сводке.
export const BirthdaySettings = ({ save }) => {
  const { user } = useApp()
  const [value, setValue] = useState(user.birthday || '')
  const dirty = value !== (user.birthday || '')
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={tr("День рождения")}>
          <input type="date" className={`${inputClass} w-48`} value={value} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Button variant="soft" disabled={!dirty} onClick={() => save({ birthday: value || '' }, value ? 'День рождения сохранён 🎂' : 'Дата удалена')}>
          {tr("Сохранить")}
        </Button>
        {user.birthday && (
          <button type="button" onClick={() => { setValue(''); save({ birthday: '' }, 'Дата удалена') }} className="h-10 text-sm text-danger font-semibold cursor-pointer hover:underline">
            {tr("Убрать")}
          </button>
        )}
      </div>
      <div className="flex items-center gap-4">
        <div className="flex-1">
          <p className="font-semibold">{tr("Скрыть год рождения")}</p>
          <p className="text-sm text-muted">{tr("Коллеги увидят только день и месяц.")}</p>
        </div>
        <Toggle checked={!!user.birthday_hide_year} onChange={(v) => save({ birthday_hide_year: v }, null)} />
      </div>
      {user.hired_at && <p className="text-sm text-muted">{tr("В компании с")} {new Date(user.hired_at).toLocaleDateString(getLocale(), { day: 'numeric', month: 'long', year: 'numeric' })} {tr("— годовщину отметим в ленте 🎉")}</p>}
    </div>
  )
}

export const DigestSettings = ({ save }) => {
  const { user } = useApp()
  return (
    <div className="flex items-center gap-4">
      <div className="flex-1">
        <p className="font-semibold">{tr("☀️ Утренняя сводка")}</p>
        <p className="text-sm text-muted">{tr("В 9:00 по вашему времени: встречи, задачи на день, просроченное и праздники коллег.")}</p>
        <button type="button" onClick={() => window.dispatchEvent(new Event('bastion:digest'))} className="text-sm font-semibold text-accent-ink mt-1 cursor-pointer hover:underline">
          {tr("Показать сейчас")}
        </button>
      </div>
      <Toggle checked={user.digest_enabled !== false} onChange={(v) => save({ digest_enabled: v }, v ? 'Сводка включена' : 'Сводка выключена')} />
    </div>
  )
}

// Быстрые ответы: «/шорткат» в поле ввода подставляет готовый текст.
export const QuickReplies = () => {
  const { isAdmin, toast } = useApp()
  const [list, setList] = useState(null)
  const [form, setForm] = useState(null) // { id?, shortcut, text, company }
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.get('/api/quick-replies').then(setList).catch(() => setList([]))
  }, [])

  const save = async () => {
    setBusy(true)
    try {
      const body = { shortcut: form.shortcut.trim().replace(/^\//, ''), text: form.text.trim(), company: !!form.company }
      const saved = form.id ? await api.patch(`/api/quick-replies/${form.id}`, body) : await api.post('/api/quick-replies', body)
      setList((l) => (form.id ? l.map((x) => (x.id === saved.id ? saved : x)) : [...l, saved]))
      quickRepliesChanged()
      setForm(null)
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const remove = async (q) => {
    if (!window.confirm(tr("Удалить быстрый ответ /{value0}?", { value0: q.shortcut }))) return
    try {
      await api.del(`/api/quick-replies/${q.id}`)
      setList((l) => l.filter((x) => x.id !== q.id))
      quickRepliesChanged()
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  if (!list) return <div className="py-3 grid place-items-center"><Spinner className="w-5 h-5" /></div>
  const valid = form && /^\/?[\p{L}\d_-]{1,32}$/u.test(form.shortcut.trim()) && form.text.trim()
  return (
    <div>
      {list.length > 0 ? (
        <ul className="divide-y divide-line -mt-1 mb-3">
          {list.map((q) => (
            <li key={q.id} className="py-2.5 flex items-start gap-3">
              <code className="shrink-0 mt-0.5 px-2 py-0.5 rounded-md bg-accent-soft text-accent-ink text-[13px] font-semibold">/{q.shortcut}</code>
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] line-clamp-2 whitespace-pre-wrap">{q.text}</span>
                {q.company && <span className="text-[11.5px] text-muted inline-flex items-center gap-1"><Icon name="building" className="w-3 h-3" />{tr("для всей компании")}</span>}
              </span>
              {q.can_edit && (
                <>
                  <IconButton icon="edit" label={tr("Изменить")} onClick={() => setForm({ ...q })} size="w-4 h-4" />
                  <IconButton icon="trash" label={tr("Удалить")} onClick={() => remove(q)} size="w-4 h-4" />
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !form && <p className="text-sm text-muted mb-3">{tr("Наберите в чате «/» и имя шаблона — текст подставится сам. Например, /реквизиты или /созвон.")}</p>
      )}
      {form ? (
        <div className="rounded-xl bg-hover/60 p-3 space-y-3">
          <Field label={tr("Команда")}>
            <div className="flex items-center">
              <span className="h-10 px-3 grid place-items-center rounded-l-xl bg-raised border border-r-0 border-line text-muted font-semibold">/</span>
              <input className={`${inputClass} rounded-l-none`} value={form.shortcut} onChange={(e) => setForm((f) => ({ ...f, shortcut: e.target.value.replace(/\s/g, '') }))} placeholder={tr("реквизиты")} maxLength={33} autoFocus />
            </div>
          </Field>
          <Field label={tr("Текст")}>
            <textarea className={`${inputClass} h-28 py-2.5 resize-y`} value={form.text} onChange={(e) => setForm((f) => ({ ...f, text: e.target.value }))} maxLength={4000} placeholder={tr("ООО «CompWork», ИНН …")} />
          </Field>
          {isAdmin && !form.id && (
            <label className="flex items-center gap-3 cursor-pointer">
              <Toggle checked={!!form.company} onChange={(v) => setForm((f) => ({ ...f, company: v }))} />
              <span className="text-sm">{tr("Доступен всем сотрудникам компании")}</span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setForm(null)}>{tr("Отмена")}</Button>
            <Button loading={busy} disabled={!valid} onClick={save}>{tr("Сохранить")}</Button>
          </div>
        </div>
      ) : (
        <Button variant="soft" onClick={() => setForm({ shortcut: '', text: '', company: false })}><Icon name="plus" className="w-4 h-4" /> {tr("Быстрый ответ")}</Button>
      )}
    </div>
  )
}

// Быстрая реакция: двойной клик или двойное касание по сообщению.
export const QuickReactionSettings = () => {
  const [current, setCurrent] = useState(getQuickReaction)
  return (
    <div>
      <p className="text-sm text-muted mb-2">{tr("Двойной клик (или двойное касание) по сообщению ставит эту реакцию.")}</p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={tr("Быстрая реакция")}>
        {QUICK_REACTIONS.map((e) => (
          <button
            key={e}
            type="button"
            role="radio"
            aria-checked={current === e}
            onClick={() => {
              setQuickReaction(e)
              setCurrent(e)
            }}
            className={`w-11 h-11 rounded-xl text-2xl cursor-pointer transition ${current === e ? 'bg-accent-soft ring-2 ring-accent scale-105' : 'bg-hover hover:scale-105'}`}
          >
            {e}
          </button>
        ))}
      </div>
    </div>
  )
}
