import { tr } from '../../lib/i18n.js'
import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { CURRENCIES, fromLocalInput, OPEN_STAGES, toLocalInput } from '../../lib/work'
import { Button, Field, inputClass, Modal } from '../ui/kit'
import Icon from '../ui/Icon'
import { PeopleField } from './ui'

// Создание и правка сделки; клиента можно выбрать или завести тут же.
const DealForm = ({ open, onClose, deal = null, initialStage = 'new', onSaved }) => {
  const { user, toast } = useApp()
  const editing = !!deal
  const [title, setTitle] = useState(deal?.title || '')
  const [amount, setAmount] = useState(deal ? String(deal.amount) : '')
  const [currency, setCurrency] = useState(deal?.currency || 'RUB')
  const [stage, setStage] = useState(deal?.stage || initialStage)
  const [responsible, setResponsible] = useState(deal?.responsible || user)
  const [closeDate, setCloseDate] = useState(toLocalInput(deal?.close_date))
  const [contact, setContact] = useState(deal?.contact || null)
  const [mode, setMode] = useState(deal?.contact ? 'pick' : 'new')
  const [nc, setNc] = useState({ name: '', company: '', phone: '', email: '' })
  const [contacts, setContacts] = useState([])
  const [cq, setCq] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (mode !== 'pick') return
    const t = setTimeout(() => api.get('/api/crm/contacts', { q: cq || undefined }).then(setContacts).catch(() => {}), 200)
    return () => clearTimeout(t)
  }, [cq, mode])

  const save = async () => {
    if (!title.trim()) return toast(tr("Назовите сделку"), 'error')
    const sum = Number(String(amount).replace(/\s/g, '').replace(',', '.')) || 0
    const body = {
      title: title.trim(),
      amount: sum,
      currency,
      responsible_id: responsible?.id,
      close_date: fromLocalInput(closeDate),
    }
    if (mode === 'pick' && contact) body.contact_id = contact.id
    setBusy(true)
    try {
      let saved
      if (editing) {
        saved = await api.patch(`/api/crm/deals/${deal.id}`, { ...body, stage: stage !== deal.stage ? stage : undefined })
      } else {
        if (mode === 'new' && nc.name.trim()) body.contact = { name: nc.name.trim(), company: nc.company || null, phone: nc.phone || null, email: nc.email || null }
        saved = await api.post('/api/crm/deals', { ...body, stage, comment: comment.trim() || null })
        toast(tr("Сделка создана"))
      }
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
      title={editing ? tr("Редактировать сделку") : tr("Новая сделка")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button onClick={save} loading={busy}>{editing ? tr("Сохранить") : tr("Создать сделку")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Название")}>
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Например, «Поставка оборудования»")} maxLength={200} autoFocus />
        </Field>
        <div className="grid grid-cols-[1fr_110px] gap-2">
          <Field label={tr("Сумма")}>
            <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
          </Field>
          <Field label={tr("Валюта")}>
            <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
        </div>
        {(!editing || OPEN_STAGES.some((s) => s.id === deal.stage)) && (
          <Field label={tr("Стадия")}>
            <select className={inputClass} value={stage} onChange={(e) => setStage(e.target.value)}>
              {OPEN_STAGES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </Field>
        )}
        <PeopleField label={tr("Ответственный")} single value={responsible} onChange={setResponsible} />
        <Field label={tr("Плановая дата закрытия")}>
          <input type="datetime-local" className={inputClass} value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
        </Field>

        <div>
          <div className="flex items-center gap-3 mb-2">
            <span className="text-[13px] font-semibold text-muted">{tr("Клиент")}</span>
            <div className="flex rounded-full bg-raised border border-line p-0.5 ml-auto">
              {[
                ['new', 'Новый'],
                ['pick', 'Из базы'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  className={`h-7 px-3 rounded-full text-[12.5px] font-semibold cursor-pointer ${mode === id ? 'bg-panel shadow-sm' : 'text-muted'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {mode === 'new' ? (
            editing ? (
              <p className="text-[13px] text-muted">{tr("Новых клиентов добавляйте во вкладке «Клиенты», затем выберите из базы.")}</p>
            ) : (
              <div className="grid sm:grid-cols-2 gap-2">
                <input className={inputClass} placeholder={tr("Имя контакта")} value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} maxLength={120} />
                <input className={inputClass} placeholder={tr("Компания")} value={nc.company} onChange={(e) => setNc({ ...nc, company: e.target.value })} maxLength={160} />
                <input className={inputClass} placeholder={tr("Телефон")} type="tel" value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} maxLength={40} />
                <input className={inputClass} placeholder="E-mail" type="email" value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} maxLength={160} />
              </div>
            )
          ) : (
            <div>
              {contact && (
                <div className="flex items-center gap-2 mb-2 px-3 py-2 rounded-xl bg-accent-soft">
                  <Icon name="user" className="w-4 h-4 text-accent-ink" />
                  <span className="flex-1 min-w-0 truncate text-[14px] font-semibold">
                    {contact.name}
                    {contact.company ? ` · ${contact.company}` : ''}
                  </span>
                  <button type="button" className="text-muted hover:text-danger cursor-pointer" onClick={() => setContact(null)} aria-label={tr("Убрать клиента")}>
                    <Icon name="x" className="w-4 h-4" />
                  </button>
                </div>
              )}
              <input className={inputClass} placeholder={tr("Поиск по имени, компании, телефону")} value={cq} onChange={(e) => setCq(e.target.value)} />
              <ul className="mt-1.5 max-h-40 overflow-y-auto">
                {contacts.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => setContact(c)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-hover cursor-pointer text-[14px]">
                      <b>{c.name}</b> <span className="text-muted">{[c.company, c.phone].filter(Boolean).join(' · ')}</span>
                    </button>
                  </li>
                ))}
                {contacts.length === 0 && <li className="text-[13px] text-faint px-3 py-2">{tr("Клиентов не найдено")}</li>}
              </ul>
            </div>
          )}
        </div>
        {!editing && (
          <Field label={tr("Комментарий")}>
            <textarea className={`${inputClass} !h-auto min-h-20 py-2.5`} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder={tr("Откуда пришёл клиент, что важно")} />
          </Field>
        )}
      </div>
    </Modal>
  )
}

export default DealForm
