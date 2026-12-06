// Учёт времени для руководителя: журнал дня, сводный табель, офисы и правила.
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useApp } from '../../context/AppContext'
import { dayMonth, duration, fromLocalInput, hm, parseYmd, toLocalInput, weekdayShort } from '../../lib/work'
import { downloadCsv, getPosition, METHOD, PRESENCE } from '../../lib/workday'
import { Avatar, Button, Empty, Field, inputClass, Modal, Spinner, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import { PresenceBadge } from './WorkDay'
import { Segmented } from './ui'

const hours = (s) => (s / 3600).toFixed(2).replace('.', ',')

// ---------- журнал дня ----------

const MARK = {
  start: { label: 'Начало дня', icon: 'play' },
  pause: { label: 'Перерыв', icon: 'pause' },
  resume: { label: 'Возврат с перерыва', icon: 'play' },
  finish: { label: 'Завершение', icon: 'stop' },
  verify: { label: 'Подтверждение присутствия', icon: 'shield' },
  auto: { label: 'Закрыт автоматически', icon: 'timer' },
  edit: { label: 'Время исправлено', icon: 'edit' },
}
const fmtDist = (m) => (m < 1000 ? `${m} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`)

export const DayDetail = ({ dayId, onClose, onChanged }) => {
  const { isAdmin, toast } = useApp()
  const [d, setD] = useState(null)
  const [edit, setEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.get(`/api/timeman/days/${dayId}`).then(setD).catch((e) => toast(e.message, 'error')), [dayId, toast])
  useEffect(() => {
    load()
  }, [load])

  const act = async (fn) => {
    setBusy(true)
    try {
      await fn()
      await load()
      onChanged?.()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const review = (decision) => act(() => api.post(`/api/timeman/days/${dayId}/review`, { decision }))
  const saveEdit = () =>
    act(async () => {
      await api.patch(`/api/timeman/days/${dayId}`, { started_at: fromLocalInput(edit.start), ended_at: edit.end ? fromLocalInput(edit.end) : null })
      setEdit(null)
    })

  return (
    <Modal open onClose={onClose} title={d ? `${weekdayShort(parseYmd(d.day))}, ${dayMonth(parseYmd(d.day))}` : 'День'} wide>
      {!d ? (
        <div className="py-10 grid place-items-center"><Spinner /></div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Avatar src={d.user?.avatar} name={d.user?.display_name} id={d.user?.id} size={44} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold truncate">{d.user?.display_name}</p>
              <p className="text-[13px] text-muted tabular-nums">
                {hm(d.started_at)} – {d.ended_at ? hm(d.ended_at) : 'сейчас'} · {duration(d.worked_seconds)}
                {d.paused_seconds ? ` · перерывы ${duration(d.paused_seconds)}` : ''}
              </p>
            </div>
          </div>
          <PresenceBadge presence={d.presence} method={d.presence_method} office={d.office} review={d.review} late={d.late_minutes} />
          {d.auto_closed && <p className="text-[13px] rounded-xl px-3 py-2 bg-[#e0901b1c] text-[#b06e10]">День забыли завершить — он закрыт автоматически. Проверьте время ухода.</p>}
          {d.reason && (
            <div className="rounded-xl bg-raised px-3 py-2">
              <p className="text-[12px] font-semibold text-muted">Причина работы вне офиса</p>
              <p className="text-[14px] whitespace-pre-wrap">{d.reason}</p>
            </div>
          )}
          {d.report && (
            <div className="rounded-xl bg-raised px-3 py-2">
              <p className="text-[12px] font-semibold text-muted">Отчёт за день</p>
              <p className="text-[14px] whitespace-pre-wrap">{d.report}</p>
            </div>
          )}

          <ol className="relative pl-6 space-y-3 before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-px before:bg-line">
            {d.marks.map((m, i) => {
              const k = MARK[m.kind] || MARK.edit
              const p = PRESENCE[m.presence]
              const suspicious = isAdmin && m.presence === 'office' && (m.method === 'qr' || m.method === 'geo') && m.office_network === false
              return (
                <li key={i} className="relative">
                  <span className="absolute -left-6 top-0.5 w-[23px] h-[23px] rounded-full grid place-items-center bg-panel border border-line" style={p ? { color: p.color, borderColor: `${p.color}66` } : undefined}>
                    <Icon name={k.icon} className="w-3 h-3" />
                  </span>
                  <p className="text-[14px] font-semibold">
                    <span className="tabular-nums text-muted font-medium mr-1.5">{hm(m.at)}</span>
                    {k.label}
                  </p>
                  <p className="text-[12.5px] text-muted">
                    {[
                      p && `${p.label}${m.office && m.presence === 'office' ? ` «${m.office}»` : ''}`,
                      m.method && m.method !== 'none' && METHOD[m.method],
                      m.distance_m != null && `${fmtDist(m.distance_m)} до офиса`,
                      m.accuracy_m != null && `±${fmtDist(m.accuracy_m)}`,
                      m.device,
                      m.ip && `IP ${m.ip}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {suspicious && <p className="text-[12px] text-[#b06e10] mt-0.5">⚠ Отметка «в офисе», но запрос пришёл не из сети офиса</p>}
                </li>
              )
            })}
            {d.marks.length === 0 && <li className="text-[13px] text-muted">Отметок нет — день записан до включения журнала.</li>}
          </ol>

          {isAdmin && (
            <div className="border-t border-line pt-4 space-y-3">
              {d.presence === 'outside' && (
                <div className="flex flex-wrap gap-2">
                  <Button variant={d.review === 'approved' ? 'primary' : 'soft'} loading={busy} onClick={() => review('approved')} className="flex-1">
                    <Icon name="check" className="w-4 h-4" /> Засчитать
                  </Button>
                  <Button variant={d.review === 'rejected' ? 'danger' : 'ghost'} loading={busy} onClick={() => review('rejected')} className="flex-1">
                    Не засчитывать
                  </Button>
                </div>
              )}
              {edit ? (
                <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                  <Field label="Начало"><input type="datetime-local" className={inputClass} value={edit.start} onChange={(e) => setEdit({ ...edit, start: e.target.value })} /></Field>
                  <Field label="Конец"><input type="datetime-local" className={inputClass} value={edit.end} onChange={(e) => setEdit({ ...edit, end: e.target.value })} /></Field>
                  <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => setEdit(null)}>Отмена</Button>
                    <Button loading={busy} onClick={saveEdit}>Сохранить</Button>
                  </div>
                </div>
              ) : (
                <button type="button" className="text-[13px] font-semibold text-accent-ink cursor-pointer" onClick={() => setEdit({ start: toLocalInput(d.started_at), end: d.ended_at ? toLocalInput(d.ended_at) : '' })}>
                  Исправить время
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

// ---------- сводный табель ----------

export const Summary = ({ month, nav }) => {
  const { toast } = useApp()
  const [data, setData] = useState(null)
  useEffect(() => {
    let alive = true
    setData(null)
    api
      .get('/api/timeman/summary', { month })
      .then((d) => alive && setData(d))
      .catch((e) => toast(e.message, 'error'))
    return () => {
      alive = false
    }
  }, [month, toast])

  const exportCsv = () =>
    downloadCsv(`tabel-${data.month}.csv`, [
      ['Сотрудник', 'Должность', 'Отдел', 'Часов', 'Дней', 'В офисе', 'Удалённо', 'Вне офиса', 'Опозданий', 'Минут опозданий', 'Отпуск', 'Больничный', 'Командировка', 'Отгул', 'На проверке'],
      ...data.rows.map((r) => [
        r.user.display_name,
        r.user.position || '',
        r.user.department || '',
        hours(r.total_seconds),
        r.days_worked,
        r.office_days,
        r.remote_days,
        r.outside_days,
        r.late_days,
        r.late_minutes,
        r.absences.vacation || 0,
        r.absences.sick || 0,
        r.absences.trip || 0,
        r.absences.dayoff || 0,
        r.pending,
      ]),
    ])

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5">
        <div className="flex items-center gap-3 flex-wrap mb-3">
          {nav}
          {data && <span className="text-[13px] text-muted">Рабочих дней в месяце: {data.workdays}</span>}
          <Button variant="soft" className="ml-auto !h-9" disabled={!data} onClick={exportCsv}>
            <Icon name="download" className="w-4 h-4" /> Excel (CSV)
          </Button>
        </div>
        {!data ? (
          <div className="py-10 grid place-items-center"><Spinner /></div>
        ) : (
          <div className="bg-panel rounded-2xl border border-line overflow-x-auto">
            <table className="w-full min-w-[760px] text-[13.5px]">
              <thead>
                <tr className="text-left text-[12px] text-muted border-b border-line">
                  <th className="font-semibold px-4 py-2.5">Сотрудник</th>
                  <th className="font-semibold px-2 py-2.5 text-right">Часы</th>
                  <th className="font-semibold px-2 py-2.5 text-right">Дни</th>
                  <th className="font-semibold px-2 py-2.5 text-right" title="В офисе / удалённо / вне офиса">Офис · удал. · вне</th>
                  <th className="font-semibold px-2 py-2.5 text-right">Опоздания</th>
                  <th className="font-semibold px-2 py-2.5">Отсутствия</th>
                  <th className="font-semibold px-4 py-2.5 text-right">Проверка</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.rows.map((r) => {
                  const rate = data.workdays ? Math.min(1, r.days_worked / data.workdays) : 0
                  const abs = Object.entries(r.absences)
                  return (
                    <tr key={r.user.id} className="hover:bg-hover/60">
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Avatar src={r.user.avatar} name={r.user.display_name} id={r.user.id} size={30} />
                          <span className="min-w-0">
                            <span className="block font-semibold truncate">{r.user.display_name}</span>
                            <span className="block text-[12px] text-muted truncate">{r.user.position || r.user.department || '—'}</span>
                          </span>
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right font-bold tabular-nums">{duration(r.total_seconds)}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {r.days_worked}
                        <span className="block h-1 w-14 ml-auto mt-1 rounded-full bg-raised overflow-hidden">
                          <span className="block h-full rounded-full bg-ok" style={{ width: `${rate * 100}%` }} />
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        <span className="text-ok font-semibold">{r.office_days}</span> · <span className="text-[#8b5cf6]">{r.remote_days}</span> ·{' '}
                        <span className={r.outside_days ? 'text-[#c27a12] font-semibold' : 'text-faint'}>{r.outside_days}</span>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{r.late_days ? <span className="text-[#c27a12] font-semibold">{r.late_days} · {duration(r.late_minutes * 60)}</span> : <span className="text-faint">—</span>}</td>
                      <td className="px-2 py-2.5 text-[12.5px] text-muted">{abs.length ? abs.map(([k, n]) => `${{ vacation: 'отпуск', sick: 'больничный', trip: 'командировка', dayoff: 'отгул', remote: 'удалёнка' }[k]} ${n} дн.`).join(', ') : '—'}</td>
                      <td className="px-4 py-2.5 text-right">{r.pending ? <span className="text-[12px] font-bold rounded-full px-2 py-0.5 bg-[#e0901b1c] text-[#c27a12]">{r.pending}</span> : <span className="text-faint">—</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------- офисы и правила ----------

const MODES = [
  { id: 'off', label: 'Выключено' },
  { id: 'soft', label: 'Мягкий' },
  { id: 'strict', label: 'Строгий' },
]
const MODE_HINT = {
  off: 'День начинается без проверки места.',
  soft: 'Место проверяется автоматически. Если сотрудник не в офисе — он подтверждает это, и день помечается «вне офиса».',
  strict: 'Вне офиса день начинается только с причиной и уходит руководителю на проверку. Удалёнка и командировки по графику отсутствий проходят сами.',
}

const OfficeForm = ({ office, myIp, onClose, onSaved }) => {
  const { toast } = useApp()
  const [f, setF] = useState(() => ({
    name: office?.name || '',
    address: office?.address || '',
    lat: office?.lat ?? '',
    lng: office?.lng ?? '',
    radius_m: office?.radius_m || 150,
    networks: office?.networks || '',
  }))
  const [busy, setBusy] = useState(null)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const here = async () => {
    setBusy('geo')
    const p = await getPosition()
    setBusy(null)
    if (p.error) return toast(p.error, 'error')
    setF((x) => ({ ...x, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) }))
    if (p.accuracy > 100) toast(`Точность ±${Math.round(p.accuracy)} м — лучше определить у окна или ввести координаты с карты`)
  }
  const addIp = () => {
    if (!myIp) return
    const lines = f.networks.split('\n').map((s) => s.trim()).filter(Boolean)
    if (!lines.includes(myIp)) setF({ ...f, networks: [...lines, myIp].join('\n') })
  }
  const save = async () => {
    setBusy('save')
    try {
      const body = { ...f, lat: f.lat === '' ? null : Number(f.lat), lng: f.lng === '' ? null : Number(f.lng), radius_m: Number(f.radius_m), address: f.address || null, networks: f.networks || null }
      if (office) await api.patch(`/api/timeman/offices/${office.id}`, body)
      else await api.post('/api/timeman/offices', body)
      onSaved()
      onClose()
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(null)
    }
  }
  return (
    <Modal open onClose={onClose} title={office ? 'Офис' : 'Новый офис'} wide footer={<><Button variant="ghost" onClick={onClose}>Отмена</Button><Button onClick={save} loading={busy === 'save'} disabled={!f.name.trim()}>Сохранить</Button></>}>
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Название"><input className={inputClass} value={f.name} onChange={set('name')} maxLength={80} placeholder="Главный офис" autoFocus /></Field>
          <Field label="Адрес"><input className={inputClass} value={f.address} onChange={set('address')} maxLength={200} placeholder="Улица, дом" /></Field>
        </div>
        <section className="rounded-2xl border border-line p-3.5 space-y-3">
          <p className="font-semibold text-[14px] flex items-center gap-2"><Icon name="location" className="w-4 h-4 text-accent-ink" /> Геозона</p>
          <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
            <Field label="Широта"><input className={inputClass} inputMode="decimal" value={f.lat} onChange={set('lat')} placeholder="55.755800" /></Field>
            <Field label="Долгота"><input className={inputClass} inputMode="decimal" value={f.lng} onChange={set('lng')} placeholder="37.617300" /></Field>
            <Button variant="soft" onClick={here} loading={busy === 'geo'} className="col-span-2 sm:col-span-1">Я сейчас в офисе</Button>
          </div>
          <label className="block">
            <span className="flex justify-between text-[13px] font-semibold"><span>Радиус</span><span className="tabular-nums text-muted">{f.radius_m} м</span></span>
            <input type="range" min={30} max={1000} step={10} value={f.radius_m} onChange={set('radius_m')} className="w-full accent-[var(--accent)]" />
          </label>
        </section>
        <section className="rounded-2xl border border-line p-3.5 space-y-2">
          <p className="font-semibold text-[14px] flex items-center gap-2"><Icon name="wifi" className="w-4 h-4 text-accent-ink" /> Сеть офиса</p>
          <p className="text-[12.5px] text-muted">Публичные IP-адреса интернета в офисе — по одному в строке (можно сеть: 203.0.113.0/28). Подключитесь к офисному Wi-Fi и нажмите кнопку ниже.</p>
          <textarea className={`${inputClass} !h-auto min-h-20 py-2 font-mono text-[13px]`} value={f.networks} onChange={set('networks')} placeholder="203.0.113.7" />
          {myIp && (
            <button type="button" onClick={addIp} className="text-[13px] font-semibold text-accent-ink cursor-pointer">
              + Добавить мой текущий IP ({myIp})
            </button>
          )}
        </section>
      </div>
    </Modal>
  )
}

const Kiosk = ({ office, onRotate }) => {
  const { toast } = useApp()
  const url = `${window.location.origin}/kiosk/${office.kiosk_key}`
  return (
    <div className="flex flex-wrap items-center gap-2 mt-3">
      <Button variant="soft" className="!h-9" onClick={() => window.open(url, '_blank', 'noopener')}>
        <Icon name="qr" className="w-4 h-4" /> Открыть киоск
      </Button>
      <Button
        variant="ghost"
        className="!h-9"
        onClick={() => navigator.clipboard?.writeText(url).then(() => toast('Ссылка на киоск скопирована — откройте её на планшете у входа'), () => toast(url))}
      >
        <Icon name="copy" className="w-4 h-4" /> Ссылка
      </Button>
      <Button variant="ghost" className="!h-9" onClick={onRotate} title="Старая ссылка и старые QR перестанут работать">
        <Icon name="refresh" className="w-4 h-4" /> Новая ссылка
      </Button>
    </div>
  )
}

export const Offices = () => {
  const { toast } = useApp()
  const [data, setData] = useState(null)
  const [policy, setPolicy] = useState(null)
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(
    () =>
      api
        .get('/api/timeman/settings', undefined, { direct: true })
        .then((d) => {
          setData(d)
          setPolicy(d.policy)
        })
        .catch((e) => toast(e.message, 'error')),
    [toast],
  )
  useEffect(() => {
    load()
  }, [load])

  const savePolicy = async (patch) => {
    const next = { ...policy, ...patch }
    setPolicy(next)
    setSaving(true)
    try {
      setPolicy(await api.patch('/api/timeman/settings', patch))
    } catch (e) {
      toast(e.message, 'error')
      setPolicy(data.policy)
    } finally {
      setSaving(false)
    }
  }
  const rotate = async (o) => {
    if (!window.confirm(`Сделать новую ссылку для киоска «${o.name}»? Старый экран перестанет работать.`)) return
    await api.post(`/api/timeman/offices/${o.id}/rotate`).catch((e) => toast(e.message, 'error'))
    load()
  }
  const remove = async (o) => {
    if (!window.confirm(`Удалить офис «${o.name}»?`)) return
    await api.del(`/api/timeman/offices/${o.id}`).catch((e) => toast(e.message, 'error'))
    load()
  }

  if (!data || !policy) return <div className="flex-1 grid place-items-center"><Spinner /></div>
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <section className="rounded-3xl bg-panel border border-line p-5 space-y-4">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="font-bold text-[17px] flex-1">Проверка присутствия</h2>
            {saving && <Spinner className="w-4 h-4" />}
            <Segmented items={MODES} value={policy.mode} onChange={(mode) => savePolicy({ mode })} />
          </div>
          <p className="text-[13.5px] text-muted -mt-1">{MODE_HINT[policy.mode]}</p>
          {policy.mode !== 'off' && data.offices.length === 0 && (
            <p className="text-[13px] rounded-xl px-3 py-2 bg-[#e0901b1c] text-[#b06e10]">Добавьте хотя бы один офис — пока офисов нет, проверка не работает.</p>
          )}
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Начало смены" hint="Позже — опоздание (по будням)">
              <input type="time" className={inputClass} value={policy.work_start || ''} onChange={(e) => savePolicy({ work_start: e.target.value || null })} />
            </Field>
            <Field label="Допустимая задержка, мин">
              <input type="number" min={0} max={180} className={inputClass} value={policy.grace_minutes} onChange={(e) => setPolicy({ ...policy, grace_minutes: e.target.value })} onBlur={(e) => savePolicy({ grace_minutes: Number(e.target.value) || 0 })} />
            </Field>
            <Field label="Закрывать забытый день через, ч">
              <input type="number" min={6} max={24} className={inputClass} value={policy.auto_close_hours} onChange={(e) => setPolicy({ ...policy, auto_close_hours: e.target.value })} onBlur={(e) => savePolicy({ auto_close_hours: Math.min(24, Math.max(6, Number(e.target.value) || 14)) })} />
            </Field>
          </div>
          <label className="flex items-center gap-3 cursor-pointer">
            <Toggle checked={policy.verify_finish} onChange={(v) => savePolicy({ verify_finish: v })} />
            <span className="text-[14px]">Проверять место и при завершении дня <span className="text-muted">— видно, кто ушёл из офиса раньше</span></span>
          </label>
        </section>

        <section>
          <div className="flex items-center gap-3 mb-3">
            <h2 className="font-bold text-[17px] flex-1">Офисы</h2>
            <Button variant="soft" className="!h-9" onClick={() => setForm({})}>
              <Icon name="plus" className="w-4 h-4" /> Офис
            </Button>
          </div>
          {data.offices.length === 0 ? (
            <Empty
              icon="building"
              title="Офисов пока нет"
              text="Добавьте офис: сеть Wi-Fi, геозону и экран с QR-кодом на входе. Чем больше способов, тем надёжнее отметка."
              action={<Button onClick={() => setForm({})}>Добавить офис</Button>}
            />
          ) : (
            <ul className="space-y-3">
              {data.offices.map((o) => {
                const nets = o.networks ? o.networks.split('\n').length : 0
                return (
                  <li key={o.id} className="rounded-2xl bg-panel border border-line p-4">
                    <div className="flex items-start gap-3">
                      <span className="w-11 h-11 rounded-2xl grid place-items-center select-grad text-select-fg shrink-0"><Icon name="building" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold truncate">{o.name}</p>
                        {o.address && <p className="text-[13px] text-muted truncate">{o.address}</p>}
                        <div className="flex flex-wrap gap-1.5 mt-2 text-[12px] font-semibold">
                          <span className={`rounded-full px-2 py-0.5 ${nets ? 'bg-[#1f9d551c] text-ok' : 'bg-hover text-faint'}`}>📶 {nets ? `${nets} ${nets === 1 ? 'сеть' : 'сети'}` : 'Wi-Fi не задан'}</span>
                          <span className={`rounded-full px-2 py-0.5 ${o.lat != null ? 'bg-[#1f9d551c] text-ok' : 'bg-hover text-faint'}`}>📍 {o.lat != null ? `геозона ${o.radius_m} м` : 'геозона не задана'}</span>
                          <span className="rounded-full px-2 py-0.5 bg-[#1f9d551c] text-ok">🔳 QR-киоск</span>
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <button type="button" className="w-9 h-9 rounded-xl grid place-items-center hover:bg-hover cursor-pointer" aria-label="Изменить" onClick={() => setForm(o)}><Icon name="edit" className="w-4 h-4" /></button>
                        <button type="button" className="w-9 h-9 rounded-xl grid place-items-center hover:bg-hover text-danger cursor-pointer" aria-label="Удалить" onClick={() => remove(o)}><Icon name="trash" className="w-4 h-4" /></button>
                      </div>
                    </div>
                    <Kiosk office={o} onRotate={() => rotate(o)} />
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="rounded-3xl border border-line p-5 grid sm:grid-cols-3 gap-4 text-[13.5px]">
          {[
            ['wifi', 'Wi-Fi офиса', 'Самое удобное: сотрудник в офисной сети — отметка подтверждается сама, без вопросов.'],
            ['location', 'Геозона', 'Телефон сообщает место с точностью; координаты сотрудника не сохраняются — только расстояние до офиса.'],
            ['qr', 'QR на входе', 'Планшет у двери показывает код, который меняется каждые 20 секунд: сфотографировать и отметиться из дома не выйдет.'],
          ].map(([icon, t, s]) => (
            <div key={t}>
              <p className="font-semibold flex items-center gap-2"><Icon name={icon} className="w-4 h-4 text-accent-ink" /> {t}</p>
              <p className="text-muted mt-1">{s}</p>
            </div>
          ))}
        </section>
      </div>
      {form && <OfficeForm office={form.id ? form : null} myIp={data.my_ip} onClose={() => setForm(null)} onSaved={load} />}
    </div>
  )
}
