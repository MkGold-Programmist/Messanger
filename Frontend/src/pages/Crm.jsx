import { tr } from '../lib/i18n.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import { api } from '../lib/api'
import { useApp } from '../context/AppContext'
import { DEAL_STAGES, dueLabel, money, OPEN_STAGES, stageOf } from '../lib/work'
import { Avatar, Button, Empty, Field, IconButton, inputClass, Modal, Spinner } from '../components/ui/kit'
import Icon from '../components/ui/Icon'
import { PageHeader, Segmented, Stat } from '../components/work/ui'
import WorkTabs from '../components/work/WorkTabs'
import Kanban from '../components/work/Kanban'
import DealForm from '../components/work/DealForm'
import DealCard from '../components/work/DealCard'

const DealTile = ({ d, onOpen }) => (
  <button type="button" onClick={() => onOpen(d.id)} className="w-full text-left bg-panel rounded-xl border border-line p-3 hover:shadow-[var(--shadow)] transition cursor-pointer">
    <p className="font-semibold text-[14px] leading-snug break-words">{d.title}</p>
    <p className="font-display font-bold text-[16px] mt-1 tabular-nums">{money(d.amount, d.currency)}</p>
    {d.contact && (
      <p className="text-[12.5px] text-muted truncate mt-0.5">
        {d.contact.name}
        {d.contact.company ? ` · ${d.contact.company}` : ''}
      </p>
    )}
    <div className="flex items-center gap-2 mt-2">
      <span className={`text-[12px] flex-1 truncate ${d.overdue ? 'text-danger font-semibold' : 'text-faint'}`}>
        {d.close_date ? dueLabel(d.close_date) : d.days_in_stage ? tr("{value0} дн. на стадии", { value0: d.days_in_stage }) : tr("сегодня на стадии")}
      </span>
      {d.responsible && <Avatar src={d.responsible.avatar} name={d.responsible.display_name} id={d.responsible.id} size={22} />}
    </div>
  </button>
)

const Deals = ({ mine, q, onOpen, reloadKey, onCreate }) => {
  const { toast } = useApp()
  const [deals, setDeals] = useState(null)
  const [closed, setClosed] = useState(false)
  const [cutoff, setCutoff] = useState(0)

  const load = useCallback(
    () =>
      api
        .get('/api/crm/deals', { mine: mine || undefined, q: q || undefined })
        .then((list) => {
          // Закрытые сделки по умолчанию — только за последние 30 дней, чтобы доска не разрасталась.
          setCutoff(Date.now() - 30 * 864e5)
          setDeals(list)
        })
        .catch((e) => toast(e.message, 'error')),
    [mine, q, toast],
  )

  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0)
    return () => clearTimeout(t)
  }, [load, q, reloadKey])

  const move = async (deal, _from, to) => {
    if (!deal.can_edit) return toast(tr("Стадию меняет ответственный"), 'error')
    let body = { stage: to }
    if (to === 'lost') {
      const reason = window.prompt(tr("Почему сделка провалена?"))
      if (!reason || !reason.trim()) return
      body = { stage: to, lost_reason: reason.trim() }
    }
    setDeals((list) => list.map((d) => (d.id === deal.id ? { ...d, stage: to } : d)))
    try {
      const next = await api.patch(`/api/crm/deals/${deal.id}`, body)
      setDeals((list) => list.map((d) => (d.id === deal.id ? next : d)))
      if (to === 'won') toast(tr("🎉 Сделка «{value0}» выиграна!", { value0: deal.title }))
    } catch (e) {
      toast(e.message, 'error')
      load()
    }
  }

  if (!deals) return <div className="flex-1 grid place-items-center"><Spinner /></div>

  const recent = (d) => closed || !d.closed_at || new Date(d.closed_at).getTime() >= cutoff
  const columns = DEAL_STAGES.map((s, i) => {
    const items = deals.filter((d) => d.stage === s.id && recent(d))
    const sum = items.filter((d) => d.currency === 'RUB').reduce((a, d) => a + d.amount, 0)
    const open = i < OPEN_STAGES.length
    return { id: s.id, title: s.label, color: s.color, items, meta: money(sum, 'RUB', true), step: open ? i + 1 : undefined, steps: open ? OPEN_STAGES.length : undefined }
  })

  return (
    <>
      <div className="px-4 sm:px-6 pt-3 flex items-center gap-3 text-[13px]">
        <span className="text-muted">
          {tr("В работе:")} <b className="text-fg">{deals.filter((d) => OPEN_STAGES.some((s) => s.id === d.stage)).length}</b> {tr("на")}{' '}
          <b className="text-fg">{money(deals.filter((d) => OPEN_STAGES.some((s) => s.id === d.stage) && d.currency === 'RUB').reduce((a, d) => a + d.amount, 0), 'RUB', true)}</b>
        </span>
        <label className="ml-auto flex items-center gap-1.5 text-muted cursor-pointer">
          <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} className="accent-[var(--accent)]" />
          {tr("Закрытые за всё время")}
        </label>
      </div>
      {deals.length === 0 && !q ? (
        <Empty
          icon="briefcase"
          title={tr("Воронка пуста")}
          text={tr("Создайте первую сделку — и ведите её по стадиям от заявки до оплаты, перетаскивая карточки.")}
          action={<Button onClick={onCreate}>{tr("Создать сделку")}</Button>}
        />
      ) : (
        <Kanban columns={columns} onMove={move} renderCard={(d) => <DealTile d={d} onOpen={onOpen} />} colWidth="w-[270px]" empty={tr("Перетащите сделку сюда")} />
      )}
    </>
  )
}

const ContactForm = ({ contact, onClose, onSaved }) => {
  const { toast } = useApp()
  const [f, setF] = useState({ name: '', company: '', position: '', phone: '', email: '', notes: '', ...(contact || {}) })
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!f.name.trim()) return toast(tr("Укажите имя"), 'error')
    setBusy(true)
    const body = Object.fromEntries(['name', 'company', 'position', 'phone', 'email', 'notes'].map((k) => [k, (f[k] || '').trim() || null]))
    try {
      onSaved(contact?.id ? await api.patch(`/api/crm/contacts/${contact.id}`, body) : await api.post('/api/crm/contacts', body))
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal
      open
      onClose={onClose}
      title={contact?.id ? tr("Клиент") : tr("Новый клиент")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button onClick={save} loading={busy}>{tr("Сохранить")}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={tr("Имя")}><input className={inputClass} value={f.name} onChange={set('name')} maxLength={120} autoFocus /></Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={tr("Компания")}><input className={inputClass} value={f.company || ''} onChange={set('company')} maxLength={160} /></Field>
          <Field label={tr("Должность")}><input className={inputClass} value={f.position || ''} onChange={set('position')} maxLength={120} /></Field>
          <Field label={tr("Телефон")}><input className={inputClass} type="tel" value={f.phone || ''} onChange={set('phone')} maxLength={40} /></Field>
          <Field label="E-mail"><input className={inputClass} type="email" value={f.email || ''} onChange={set('email')} maxLength={160} /></Field>
        </div>
        <Field label={tr("Заметки")}><textarea className={`${inputClass} !h-auto min-h-20 py-2.5`} value={f.notes || ''} onChange={set('notes')} maxLength={2000} /></Field>
      </div>
    </Modal>
  )
}

const Contacts = ({ q }) => {
  const { toast } = useApp()
  const [list, setList] = useState(null)
  const [edit, setEdit] = useState(null)

  useEffect(() => {
    const t = setTimeout(() => api.get('/api/crm/contacts', { q: q || undefined }).then(setList).catch((e) => toast(e.message, 'error')), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q, toast])

  const remove = async (c) => {
    if (!window.confirm(tr("Удалить клиента «{value0}»?", { value0: c.name }))) return
    try {
      await api.del(`/api/crm/contacts/${c.id}`)
      setList((l) => l.filter((x) => x.id !== c.id))
    } catch (e) {
      toast(e.message, 'error')
    }
  }

  if (!list) return <div className="flex-1 grid place-items-center"><Spinner /></div>
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4">
        <div className="flex justify-end mb-3">
          <Button variant="soft" onClick={() => setEdit({})}><Icon name="plus" className="w-4 h-4" /> {tr("Клиент")}</Button>
        </div>
        {list.length === 0 ? (
          <Empty icon="user" title={tr("Клиентов пока нет")} text={tr("Клиенты появятся здесь, когда вы создадите сделку или добавите их вручную.")} />
        ) : (
          <ul className="bg-panel rounded-2xl border border-line divide-y divide-line">
            {list.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <Avatar name={c.name} id={`c${c.id}`} size={40} />
                <button type="button" className="flex-1 min-w-0 text-left cursor-pointer" onClick={() => setEdit(c)}>
                  <p className="font-semibold truncate">{c.name}</p>
                  <p className="text-[13px] text-muted truncate">{[c.company, c.position].filter(Boolean).join(', ') || tr("Без компании")}</p>
                </button>
                <div className="hidden sm:flex flex-col items-end text-[13px] shrink-0">
                  {c.phone && <a href={`tel:${c.phone}`} className="text-accent-ink hover:underline">{c.phone}</a>}
                  {c.email && <a href={`mailto:${c.email}`} className="text-muted hover:underline">{c.email}</a>}
                </div>
                <span className="text-[12px] font-semibold text-muted bg-raised rounded-full px-2 py-0.5 shrink-0" title={tr("Сделок")}>
                  {c.deals_count} {tr("сд.")}
                </span>
                <IconButton icon="trash" label={tr("Удалить клиента")} onClick={() => remove(c)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {edit && (
        <ContactForm
          contact={edit.id ? edit : null}
          onClose={() => setEdit(null)}
          onSaved={(c) => setList((l) => (l.some((x) => x.id === c.id) ? l.map((x) => (x.id === c.id ? { ...x, ...c } : x)) : [{ ...c, deals_count: 0 }, ...l]))}
        />
      )}
    </div>
  )
}

const Analytics = () => {
  const { toast } = useApp()
  const [days, setDays] = useState(30)
  const [s, setS] = useState(null)
  useEffect(() => {
    api.get('/api/crm/stats', { days }).then(setS).catch((e) => toast(e.message, 'error'))
  }, [days, toast])
  const maxSum = useMemo(() => Math.max(1, ...(s?.funnel || []).filter((f) => OPEN_STAGES.some((o) => o.id === f.stage)).map((f) => f.count)), [s])
  if (!s) return <div className="flex-1 grid place-items-center"><Spinner /></div>
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 space-y-4">
        <Segmented
          value={days}
          onChange={setDays}
          items={[
            { id: 7, icon: 'calendar', label: tr('7 дней') },
            { id: 30, icon: 'calendar', label: tr('30 дней') },
            { id: 90, icon: 'grid', label: tr('Квартал') },
            { id: 365, icon: 'chart', label: tr('Год') },
          ]}
        />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label={tr("Выиграно")} value={money(s.won_sum, 'RUB', true)} hint={tr("{value0} сделок", { value0: s.won_count })} tone="ok" />
          <Stat label={tr("В работе")} value={money(s.open_sum, 'RUB', true)} hint={tr("{value0} сделок", { value0: s.open_count })} />
          <Stat label={tr("Конверсия")} value={s.conversion == null ? '—' : `${s.conversion}%`} hint={tr("{value0} провалено", { value0: s.lost_count })} tone={s.conversion != null && s.conversion < 30 ? 'bad' : undefined} />
          <Stat label={tr("Средний чек")} value={s.avg_won ? money(s.avg_won, 'RUB', true) : '—'} hint={tr("по выигранным")} />
        </div>
        <section className="bg-panel rounded-2xl border border-line p-4">
          <h3 className="font-bold mb-3">{tr("Воронка продаж")}</h3>
          <div className="space-y-2">
            {s.funnel
              .filter((f) => OPEN_STAGES.some((o) => o.id === f.stage))
              .map((f) => (
                <div key={f.stage} className="flex items-center gap-3">
                  <span className="w-40 shrink-0 text-[13px] truncate">{f.label}</span>
                  <div className="flex-1 h-7 rounded-lg bg-raised overflow-hidden">
                    <div className="h-full rounded-lg flex items-center px-2 text-[12px] font-bold text-white transition-all" style={{ width: `${Math.max(6, (f.count / maxSum) * 100)}%`, background: stageOf(f.stage).color }}>
                      {f.count}
                    </div>
                  </div>
                  <span className="w-24 shrink-0 text-right text-[13px] font-semibold tabular-nums">{money(f.sum, 'RUB', true)}</span>
                </div>
              ))}
          </div>
        </section>
        <section className="bg-panel rounded-2xl border border-line p-4">
          <h3 className="font-bold mb-3">{tr("Лучшие менеджеры")}</h3>
          {s.managers.length === 0 ? (
            <p className="text-sm text-muted">{tr("Пока нет данных")}</p>
          ) : (
            <ol className="space-y-2">
              {s.managers.map((m, i) => (
                <li key={m.user.id} className="flex items-center gap-3">
                  <span className="w-6 text-center font-bold text-muted">{['🥇', '🥈', '🥉'][i] || i + 1}</span>
                  <Avatar src={m.user.avatar} name={m.user.display_name} id={m.user.id} size={34} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold truncate">{m.user.display_name}</span>
                    <span className="block text-[12.5px] text-muted">
                      {tr("выиграно")} {m.won} {tr("· в работе")} {m.open}
                    </span>
                  </span>
                  <span className="font-display font-bold tabular-nums">{money(m.won_sum, 'RUB', true)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  )
}

const Crm = () => {
  const { dealId } = useParams()
  const navigate = useNavigate()
  const contactQuery = useLocation().state?.contactQuery
  const [tab, setTab] = useState(contactQuery ? 'contacts' : 'deals')
  const [mine, setMine] = useState(false)
  const [q, setQ] = useState(contactQuery || '')
  const [creating, setCreating] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const bump = () => setReloadKey((k) => k + 1)

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-bg">
      <PageHeader
        nav={<WorkTabs />}
        title={tr("Сделки и клиенты")}
        subtitle={tr("Сделки, клиенты и воронка продаж")}
        icon="funnel"
        actions={
          <Button onClick={() => setCreating(true)} className="!h-9">
            <Icon name="plus" className="w-4 h-4" /> <span className="hidden sm:inline">{tr("Сделка")}</span>
          </Button>
        }
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <Segmented
            value={tab}
            onChange={setTab}
            items={[
              { id: 'deals', label: tr('Сделки'), icon: 'board' },
              { id: 'contacts', label: tr('Клиенты'), icon: 'user' },
              { id: 'stats', label: tr('Аналитика'), icon: 'chart' },
            ]}
          />
          {tab !== 'stats' && (
            <div className="sm:ml-auto flex items-center gap-2">
              {tab === 'deals' && (
                <Segmented
                  value={mine ? 'mine' : 'all'}
                  onChange={(v) => setMine(v === 'mine')}
                  items={[
                    { id: 'all', icon: 'grid', label: tr('Все') },
                    { id: 'mine', icon: 'user', label: tr('Мои') },
                  ]}
                />
              )}
              <div className="relative flex-1 sm:w-56">
                <Icon name="search" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
                <input className={`${inputClass} !h-8.5 pl-9 text-[14px]`} placeholder={tab === 'deals' ? tr("Сделка или клиент") : tr("Имя, компания, телефон")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Поиск")} />
              </div>
            </div>
          )}
        </div>
      </PageHeader>

      {tab === 'deals' && <Deals mine={mine} q={q.trim()} onOpen={(id) => navigate(`/crm/${id}`)} reloadKey={reloadKey} onCreate={() => setCreating(true)} />}
      {tab === 'contacts' && <Contacts q={q.trim()} />}
      {tab === 'stats' && <Analytics />}

      {creating && <DealForm open onClose={() => setCreating(false)} onSaved={bump} />}
      {dealId && <DealCard dealId={Number(dealId)} onClose={() => navigate('/crm')} onChanged={bump} />}
    </div>
  )
}

export default Crm
