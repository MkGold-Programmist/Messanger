import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { duration, hm } from '../../lib/work'
import { METHOD, PRESENCE, REVIEW, closeSheet, dayState, qrFromText, useDayActions, useWorkDay } from '../../lib/workday'
import { Button, inputClass, Modal, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'

// ---------- значок «где работаю» ----------

export const PresenceBadge = ({ presence, method, office, review, late, className = '' }) => {
  const p = PRESENCE[presence]
  const r = REVIEW[review]
  if (!p && !late && !r) return null
  return (
    <span className={`flex flex-wrap items-center gap-1.5 min-w-0 ${className}`}>
      {p && (
        <span className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] font-semibold max-w-full min-w-0" style={{ background: `${p.color}1c`, color: p.color }} title={method ? METHOD[method] : undefined}>
          <Icon name={p.icon} className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {p.label}
            {office ? ` · ${office}` : ''}
            {method && presence === 'office' && <span className="opacity-70 font-medium"> · {METHOD[method]}</span>}
          </span>
        </span>
      )}
      {r && (
        <span className="inline-flex items-center h-6 px-2 rounded-full text-[12px] font-semibold" style={{ background: `${r.color}1c`, color: r.color }}>
          {r.label}
        </span>
      )}
      {late > 0 && (
        <span className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] font-semibold bg-[#e0901b1c] text-[#c27a12]">
          <Icon name="timer" className="w-3.5 h-3.5" /> Опоздание {duration(late * 60)}
        </span>
      )}
    </span>
  )
}

// ---------- окно завершения дня ----------

export const FinishDayModal = ({ open, onClose, onFinish, worked }) => {
  const [report, setReport] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Завершить рабочий день"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Отмена</Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true)
              await onFinish(report.trim() || null)
              setBusy(false)
              setReport('')
              onClose()
            }}
          >
            Завершить день
          </Button>
        </>
      }
    >
      <p className="text-[14px] text-muted mb-3">
        Сегодня отработано <b className="text-fg">{duration(worked)}</b>. Коротко опишите, что сделано, — отчёт увидит руководитель.
      </p>
      <textarea className={`${inputClass} !h-auto min-h-28 py-2.5`} value={report} onChange={(e) => setReport(e.target.value)} placeholder="• Закрыл задачи…&#10;• Провёл встречу…" maxLength={4000} autoFocus />
    </Modal>
  )
}

// ---------- сканер QR внутри приложения ----------

// Камера + BarcodeDetector (Android/Chrome, десктопный Chrome). На iPhone его нет —
// там QR сканирует обычная камера: ссылка из кода сама откроет приложение.
const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia

const QrScanner = ({ onCode, onClose }) => {
  const video = useRef(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let stream
    let timer
    let stopped = false
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop())
        stream = s
        video.current.srcObject = s
        const tick = async () => {
          if (stopped) return
          try {
            const [hit] = await detector.detect(video.current)
            const code = hit && qrFromText(hit.rawValue)
            if (code) return onCode(code)
          } catch {
            /* кадр ещё не готов */
          }
          timer = setTimeout(tick, 220)
        }
        tick()
      })
      .catch(() => setError('Нет доступа к камере — разрешите его в настройках браузера'))
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [onCode])
  return (
    <div className="relative rounded-2xl overflow-hidden bg-black aspect-square max-h-[52vh] mx-auto">
      <video ref={video} autoPlay playsInline muted className="w-full h-full object-cover" />
      <div className="absolute inset-[16%] rounded-3xl border-2 border-white/80 shadow-[0_0_0_999px_rgba(0,0,0,.45)] qr-aim" />
      {error && <p className="absolute inset-x-4 bottom-4 text-center text-white text-[13px] bg-black/60 rounded-xl px-3 py-2">{error}</p>}
      <button type="button" onClick={onClose} className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/50 text-white grid place-items-center cursor-pointer" aria-label="Закрыть камеру">
        <Icon name="x" className="w-4 h-4" />
      </button>
    </div>
  )
}

// ---------- окно отметки: почему не подтвердилось и что сделать ----------

const SignalRow = ({ icon, title, value, state }) => (
  <li className="flex items-start gap-3 py-2.5">
    <span className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${state === 'ok' ? 'bg-[#1f9d551c] text-ok' : state === 'bad' ? 'bg-accent-soft text-accent-ink' : 'bg-hover text-muted'}`}>
      <Icon name={icon} className="w-[18px] h-[18px]" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-[14px] font-semibold">{title}</span>
      <span className="block text-[13px] text-muted">{value}</span>
    </span>
  </li>
)

const fmtDist = (m) => (m < 1000 ? `${m} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`)

const CheckInSheet = () => {
  const { sheet, day } = useWorkDay({ live: false })
  const { busy, start, verify } = useDayActions()
  const [reason, setReason] = useState('')
  const [scan, setScan] = useState(false)
  const open = !!sheet
  const c = sheet?.check
  const strict = c?.mode === 'strict'
  const verifyMode = sheet?.mode === 'verify'
  const act = verifyMode ? verify : start

  const onCode = useCallback(
    (qr) => {
      setScan(false)
      act({ qr })
    },
    [act],
  )

  if (!open) return null
  const geoValue = sheet.geoError
    ? sheet.geoError
    : c?.distance_m != null
      ? `${fmtDist(c.distance_m)} до «${c.office?.name || 'офиса'}»${c.accuracy_m ? ` · точность ±${fmtDist(c.accuracy_m)}` : ''}`
      : day?.check?.geo
        ? 'Не проверялась'
        : 'Геозона офиса не настроена'
  return (
    <Modal
      open
      onClose={() => {
        setScan(false)
        closeSheet()
      }}
      title={verifyMode ? 'Подтвердить присутствие' : 'Где вы сегодня?'}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <div className="radar shrink-0" aria-hidden="true">
            <span />
            <span />
            <Icon name="location" className="relative w-6 h-6" />
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-[15px]">Не удалось подтвердить, что вы в офисе</p>
            <p className="text-[13px] text-muted mt-0.5">{c?.problems?.[0] || 'Подключитесь к Wi-Fi офиса, включите геопозицию или отсканируйте QR на входе.'}</p>
          </div>
        </div>

        {scan ? (
          <QrScanner onCode={onCode} onClose={() => setScan(false)} />
        ) : (
          <ul className="divide-y divide-line rounded-2xl border border-line px-3">
            <SignalRow icon="wifi" title="Wi-Fi офиса" value={c?.method === 'wifi' ? 'Найдена' : 'Не найдена — вы не в сети офиса'} state={c?.method === 'wifi' ? 'ok' : 'bad'} />
            <SignalRow icon="location" title="Геопозиция" value={geoValue} state={c?.method === 'geo' ? 'ok' : sheet.geoError || c?.distance_m != null ? 'bad' : 'idle'} />
            <SignalRow icon="qr" title="QR-код на входе" value={canScan ? 'Отсканируйте код с экрана у входа в офис' : 'Наведите камеру телефона на код у входа — ссылка откроет приложение'} state="idle" />
          </ul>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="soft" loading={busy === sheet.mode} onClick={() => act()} className="flex-1">
            <Icon name="refresh" className="w-4 h-4" /> Проверить ещё раз
          </Button>
          {canScan && !scan && (
            <Button variant="soft" onClick={() => setScan(true)} className="flex-1">
              <Icon name="qr" className="w-4 h-4" /> Сканировать QR
            </Button>
          )}
        </div>

        {!verifyMode && (
          <div className="rounded-2xl bg-raised p-3.5 space-y-2.5">
            <p className="text-[14px] font-semibold">Работаю не из офиса</p>
            <textarea
              className={`${inputClass} !h-auto min-h-[72px] py-2`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              placeholder={strict ? 'Причина обязательна: встреча у клиента, жду мастера…' : 'Причина (необязательно)'}
            />
            <Button
              className="w-full"
              disabled={strict && !reason.trim()}
              loading={busy === 'start' && !!reason}
              onClick={() => start({ reason: reason.trim() || null, confirmOutside: true }).then((d) => d && setReason(''))}
            >
              Начать день вне офиса
            </Button>
            <p className="text-[12px] text-faint">{strict ? 'День уйдёт руководителю на проверку — он увидит причину.' : 'В табеле день будет отмечен как «вне офиса».'}</p>
          </div>
        )}
      </div>
    </Modal>
  )
}

/**
 * Слой рабочего дня в оболочке приложения: окно отметки и обработка ссылки из QR-кода
 * (/timeman?qr=…), открытой камерой телефона на любом экране.
 */
export const WorkDayLayer = () => {
  const { day } = useWorkDay({ live: false })
  const { start, verify } = useDayActions()
  const location = useLocation()
  const navigate = useNavigate()
  const handled = useRef(null)
  const qr = new URLSearchParams(location.search).get('qr')

  useEffect(() => {
    if (!qr || !day || handled.current === qr) return
    handled.current = qr
    navigate(location.pathname, { replace: true })
    if (day.status === 'working' || day.status === 'paused') verify({ qr })
    else start({ qr })
  }, [qr, day, start, verify, navigate, location.pathname])

  return <CheckInSheet />
}

// ---------- кнопка в боковой панели ----------

export const DayButtons = ({ big = false, onFinish }) => {
  const { day } = useWorkDay({ live: false })
  const { busy, start, pause, resume, verify } = useDayActions()
  if (!day) return null
  const h = big ? '!h-12' : ''
  const wide = big ? 'flex-1 sm:flex-none' : ''
  const canVerify = day.check?.active && day.presence === 'outside' && (day.status === 'working' || day.status === 'paused')
  return (
    <>
      {(day.status === 'off' || day.status === 'done') && (
        <Button onClick={() => start()} loading={busy === 'start'} className={`${wide} ${h} !bg-ok !text-white`}>
          <Icon name="play" className="w-4 h-4" /> {day.status === 'done' ? 'Продолжить день' : 'Начать рабочий день'}
        </Button>
      )}
      {day.status === 'working' && (
        <>
          <Button variant="soft" onClick={pause} loading={busy === 'pause'} className={`${wide} ${h}`}><Icon name="pause" className="w-4 h-4" /> Перерыв</Button>
          <Button onClick={onFinish} className={`${wide} ${h}`}><Icon name="stop" className="w-3.5 h-3.5" /> Завершить</Button>
        </>
      )}
      {day.status === 'paused' && (
        <>
          <Button onClick={resume} loading={busy === 'resume'} className={`${wide} ${h} !bg-ok !text-white`}><Icon name="play" className="w-4 h-4" /> Продолжить</Button>
          <Button variant="soft" onClick={onFinish} className={`${wide} ${h}`}>Завершить</Button>
        </>
      )}
      {canVerify && (
        <Button variant="ghost" onClick={() => verify()} loading={busy === 'verify'} className={`${wide} ${h}`}>
          <Icon name="building" className="w-4 h-4" /> Я в офисе
        </Button>
      )}
    </>
  )
}

// Кнопка в боковой панели: статус дня и быстрые действия.
export const WorkDayButton = () => {
  const { day, live } = useWorkDay()
  const { finish } = useDayActions()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const box = useRef(null)

  useEffect(() => {
    if (!open) return
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  if (!day) return null
  const st = dayState(day.status)
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-14 py-1.5 rounded-xl flex flex-col items-center gap-0.5 text-rail-muted hover:text-rail-fg hover:bg-rail-hover cursor-pointer"
        title={st.label}
        aria-label={`Рабочий день: ${st.label}`}
      >
        <span className="relative">
          <Icon name="clock" className="w-[22px] h-[22px]" />
          <span className={`absolute -right-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full border-2 border-rail ${day.status === 'working' ? 'live-dot' : ''}`} style={{ background: st.color }} />
        </span>
        <span className="text-[10.5px] font-bold tabular-nums">{day.status === 'off' ? 'Начать' : duration(live, true).slice(0, -3)}</span>
      </button>
      {open && (
        <div className="absolute left-full bottom-0 ml-2 w-76 glass-strong rounded-2xl border border-glass shadow-[var(--shadow)] p-4 z-50 animate-pop">
          <p className="text-[12px] font-bold" style={{ color: st.color }}>{st.label}</p>
          <p className="font-display font-bold text-[28px] tabular-nums mt-0.5">{duration(live, true)}</p>
          {day.started_at && <p className="text-[12.5px] text-muted">Начало в {hm(day.started_at)}{day.paused_seconds ? ` · перерывы ${duration(day.paused_seconds)}` : ''}</p>}
          {day.status === 'off' && day.check?.network && <p className="text-[12.5px] text-ok mt-1">📶 Вы в сети офиса «{day.check.network.name}»</p>}
          <PresenceBadge presence={day.presence} office={day.office} review={day.review} late={day.late_minutes} className="mt-2" />
          <div className="flex flex-col gap-2 mt-3">
            <DayButtons onFinish={() => setFinishing(true)} />
            <button type="button" onClick={() => { setOpen(false); navigate('/timeman') }} className="text-[13px] text-accent-ink font-semibold mt-1 cursor-pointer">
              Табель и команда →
            </button>
          </div>
        </div>
      )}
      <FinishDayModal open={finishing} onClose={() => setFinishing(false)} worked={live} onFinish={finish} />
    </div>
  )
}

export const DayLoading = () => (
  <div className="py-10 grid place-items-center"><Spinner /></div>
)
