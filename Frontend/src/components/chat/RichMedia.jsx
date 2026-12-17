import { tr } from '../../lib/i18n.js'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { absoluteUrl, api } from '../../lib/api'
import { fetchFileBlob } from '../../lib/files'
import { accuracyLabel, getRate, mapLinks, mapTiles, nextRate, pickVideoMime, rateLabel, ROUND_MAX_SECONDS } from '../../lib/rich'
import { Avatar, Button, inputClass, Modal, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import UserPicker from './UserPicker'

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// Кольцо прогресса вокруг кружка.
const Ring = ({ value, size, stroke = 4, className = '' }) => {
  const r = size / 2 - stroke / 2 - 1
  const c = 2 * Math.PI * r
  return (
    <svg className={`absolute inset-0 -rotate-90 pointer-events-none ${className}`} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, value)))} className="transition-[stroke-dashoffset] duration-200 ease-linear" />
    </svg>
  )
}

// ---------- Запись кружка ----------
// Камера рисуется на квадратный холст 384×384 — получается ровный «кружок» небольшого размера,
// а камеру можно переключить прямо во время записи: запись идёт с холста, а не с камеры.
export const RoundRecorder = ({ open, onClose, onSend, onError }) => {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const rt = useRef(null)
  const [phase, setPhase] = useState('starting') // starting | recording | preview
  const [seconds, setSeconds] = useState(0)
  const [facing, setFacing] = useState('user')
  const [canFlip, setCanFlip] = useState(false)
  const [preview, setPreview] = useState(null) // { url, file }
  const [session, setSession] = useState(0) // «Переснять» запускает запись заново
  const sendRef = useRef({ onSend, onClose, now: false })
  useEffect(() => {
    sendRef.current.onSend = onSend
    sendRef.current.onClose = onClose
  })

  const cleanup = () => {
    const r = rt.current
    rt.current = null
    if (!r) return
    cancelAnimationFrame(r.raf)
    clearInterval(r.tick)
    r.recorder.ondataavailable = null
    r.recorder.onstop = null
    if (r.recorder.state !== 'inactive') r.recorder.stop()
    r.video?.getTracks().forEach((t) => t.stop())
    r.audio?.getTracks().forEach((t) => t.stop())
  }

  const camera = (mode) => navigator.mediaDevices.getUserMedia({ video: { facingMode: mode, width: { ideal: 640 }, height: { ideal: 640 } }, audio: false })

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    sendRef.current.now = false
    setPhase('starting')
    setSeconds(0)
    setPreview(null)
    setFacing('user')
    ;(async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
        onError('Браузер не поддерживает запись видео')
        onClose()
        return
      }
      let video, audio
      try {
        ;[video, audio] = await Promise.all([camera('user'), navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })])
      } catch {
        if (!cancelled) {
          onError('Нет доступа к камере или микрофону. Разрешите их в настройках браузера.')
          onClose()
        }
        return
      }
      if (cancelled) {
        video.getTracks().forEach((t) => t.stop())
        audio.getTracks().forEach((t) => t.stop())
        return
      }
      navigator.mediaDevices.enumerateDevices?.().then((d) => setCanFlip(d.filter((x) => x.kind === 'videoinput').length > 1)).catch(() => {})
      const el = videoRef.current
      el.srcObject = video
      await el.play().catch(() => {})
      const canvas = canvasRef.current
      const ctx = canvas.getContext('2d')
      const draw = () => {
        const w = el.videoWidth
        const h = el.videoHeight
        if (w && h) {
          const side = Math.min(w, h)
          ctx.drawImage(el, (w - side) / 2, (h - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
        }
        if (rt.current) rt.current.raf = requestAnimationFrame(draw)
      }
      const stream = canvas.captureStream(24)
      audio.getAudioTracks().forEach((t) => stream.addTrack(t))
      const mime = pickVideoMime()
      const recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 340000, audioBitsPerSecond: 40000 })
      const chunks = []
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      recorder.onstop = () => {
        const type = (recorder.mimeType || 'video/webm').split(';')[0]
        const file = new File(chunks, `round-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`, { type })
        cleanup()
        if (sendRef.current.now) {
          sendRef.current.onSend(file)
          sendRef.current.onClose()
          return
        }
        setPreview({ url: URL.createObjectURL(file), file })
        setPhase('preview')
      }
      const startedAt = Date.now()
      rt.current = { video, audio, recorder, raf: 0, tick: 0 }
      rt.current.raf = requestAnimationFrame(draw)
      rt.current.tick = setInterval(() => {
        const s = (Date.now() - startedAt) / 1000
        setSeconds(s)
        if (s >= ROUND_MAX_SECONDS && recorder.state === 'recording') recorder.stop()
      }, 200)
      recorder.start(500)
      setPhase('recording')
    })()
    return () => {
      cancelled = true
      cleanup()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session])

  useEffect(() => () => preview && URL.revokeObjectURL(preview.url), [preview])

  const flip = async () => {
    const r = rt.current
    if (!r) return
    const mode = facing === 'user' ? 'environment' : 'user'
    try {
      const next = await camera(mode)
      r.video.getTracks().forEach((t) => t.stop())
      r.video = next
      videoRef.current.srcObject = next
      await videoRef.current.play().catch(() => {})
      setFacing(mode)
    } catch {
      onError('Не удалось переключить камеру')
    }
  }

  const stop = () => {
    const r = rt.current
    if (r && r.recorder.state === 'recording') r.recorder.stop()
  }
  const cancel = () => {
    cleanup()
    onClose()
  }
  const send = () => {
    if (phase === 'recording') {
      // Отправить сразу, без предпросмотра — как отпустить кнопку в Telegram.
      sendRef.current.now = true
      stop()
    } else if (preview) {
      onSend(preview.file)
      onClose()
    }
  }

  if (!open) return null
  const size = 280
  return createPortal(
    <div className="fixed inset-0 z-[85] flex flex-col items-center justify-center gap-6 bg-black/80 backdrop-blur-md animate-fade" role="dialog" aria-modal="true" aria-label={tr("Видеосообщение")}>
      <p className="text-white/90 font-semibold text-[15px] flex items-center gap-2">
        {phase === 'recording' && <span className="w-2.5 h-2.5 rounded-full bg-danger animate-pulse" />}
        {phase === 'preview' ? tr("Предпросмотр") : phase === 'recording' ? fmt(seconds) : tr("Включаю камеру…")}
        {phase === 'recording' && <span className="text-white/50 font-normal">/ {fmt(ROUND_MAX_SECONDS)}</span>}
      </p>
      <div className="relative rounded-full" style={{ width: size, height: size }}>
        <div className="absolute inset-[6px] rounded-full overflow-hidden bg-black">
          {phase === 'preview' && preview ? (
            <video key={preview.url} src={preview.url} autoPlay loop playsInline className="w-full h-full object-cover" aria-label={tr("Записанное видеосообщение")} />
          ) : (
            <video ref={videoRef} muted playsInline className={`w-full h-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`} />
          )}
          {phase === 'starting' && <span className="absolute inset-0 grid place-items-center text-white"><Spinner /></span>}
        </div>
        <span className="absolute inset-0 text-white/15"><Ring value={1} size={size} /></span>
        <span className="absolute inset-0 text-accent"><Ring value={phase === 'preview' ? 1 : seconds / ROUND_MAX_SECONDS} size={size} /></span>
      </div>
      <canvas ref={canvasRef} width={360} height={360} className="hidden" />
      <div className="flex items-center gap-3">
        <button type="button" onClick={cancel} className="h-12 px-5 rounded-full bg-white/12 text-white font-semibold hover:bg-white/20 cursor-pointer">{tr("Отмена")}</button>
        {phase === 'recording' && canFlip && (
          <button type="button" onClick={flip} className="w-12 h-12 rounded-full grid place-items-center bg-white/12 text-white hover:bg-white/20 cursor-pointer" aria-label={tr("Сменить камеру")}>
            <Icon name="refresh" className="w-5 h-5" />
          </button>
        )}
        {phase === 'recording' && (
          <button type="button" onClick={stop} className="w-12 h-12 rounded-full grid place-items-center bg-white/12 text-white hover:bg-white/20 cursor-pointer" aria-label={tr("Остановить и посмотреть")}>
            <span className="w-4 h-4 rounded-[3px] bg-danger" />
          </button>
        )}
        {phase === 'preview' && (
          <button type="button" onClick={() => setSession((n) => n + 1)} className="h-12 px-5 rounded-full bg-white/12 text-white font-semibold hover:bg-white/20 cursor-pointer">
            {tr("Переснять")}
          </button>
        )}
        <button type="button" onClick={send} disabled={phase === 'starting'} className="w-14 h-14 rounded-full grid place-items-center bg-accent text-accent-fg shadow-lg hover:brightness-110 disabled:opacity-50 cursor-pointer" aria-label={tr("Отправить видеосообщение")}>
          <Icon name="send" className="w-6 h-6" />
        </button>
      </div>
      <p className="text-white/55 text-[12.5px] text-center px-6">{tr("До минуты. ■ — остановить и посмотреть, ➤ — отправить сразу")}</p>
    </div>,
    document.body,
  )
}

// ---------- Кружок в чате ----------
export const RoundVideo = ({ file }) => {
  const ref = useRef(null)
  const box = useRef(null)
  const [src, setSrc] = useState(() => ((file.parts || 1) > 1 ? null : absoluteUrl(file.url)))
  const [active, setActive] = useState(false) // смотрим со звуком
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(getRate)

  // Большой файл собирается из частей в браузере.
  useEffect(() => {
    if ((file.parts || 1) <= 1) return undefined
    let url = null
    let alive = true
    fetchFileBlob(file)
      .then((blob) => {
        if (!alive) return
        url = URL.createObjectURL(blob)
        setSrc(url)
      })
      .catch(() => {})
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [file])

  // Без звука кружок тихо крутится, только пока виден на экране.
  useEffect(() => {
    const v = ref.current
    if (!v || !box.current || typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(([e]) => {
      if (v.muted) (e.isIntersecting ? v.play().catch(() => {}) : v.pause())
    })
    io.observe(box.current)
    return () => io.disconnect()
  }, [src])

  const onMeta = () => {
    const v = ref.current
    if (v.duration === Infinity) {
      // webm из MediaRecorder: длительность становится известна после перемотки в конец.
      v.currentTime = 1e9
      v.addEventListener('timeupdate', function fix() {
        v.removeEventListener('timeupdate', fix)
        setDuration(v.duration)
        v.currentTime = 0
      })
    } else setDuration(v.duration)
  }

  const toggle = (e) => {
    e.stopPropagation()
    const v = ref.current
    if (!v) return
    if (!active) {
      document.querySelectorAll('audio, video').forEach((x) => x !== v && !x.muted && x.pause())
      v.muted = false
      v.loop = false
      v.currentTime = 0
      v.playbackRate = rate
      v.play().catch(() => {})
      setActive(true)
      // Кружок увеличивается — докручиваем ленту, чтобы он не уехал за край.
      setTimeout(() => box.current?.parentElement?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 320)
    } else if (v.paused) v.play().catch(() => {})
    else v.pause()
  }
  const onEnded = () => {
    const v = ref.current
    setActive(false)
    setTime(0)
    v.muted = true
    v.loop = true
    v.playbackRate = 1
    v.play().catch(() => {})
  }
  const changeRate = (e) => {
    e.stopPropagation()
    const r = nextRate(rate)
    setRate(r)
    if (ref.current && active) ref.current.playbackRate = r
  }

  const big = active
  return (
    <div ref={box} className={`relative select-none transition-all duration-300 ${big ? 'w-[248px] h-[248px] sm:w-[300px] sm:h-[300px]' : 'w-[200px] h-[200px] sm:w-[232px] sm:h-[232px]'}`}>
      <button type="button" onClick={toggle} className="absolute inset-0 rounded-full overflow-hidden bg-black/20 shadow-[var(--bubble-shadow)] cursor-pointer" aria-label={active && playing ? tr("Пауза") : tr("Смотреть видеосообщение")}>
        {src ? (
          <video
            ref={ref}
            src={src}
            muted
            loop
            playsInline
            preload="metadata"
            onLoadedMetadata={onMeta}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={onEnded}
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="w-full h-full grid place-items-center text-white"><Spinner /></span>
        )}
        {active && !playing && (
          <span className="absolute inset-0 grid place-items-center bg-black/25">
            <span className="w-14 h-14 rounded-full grid place-items-center bg-black/45 text-white"><Icon name="play" className="w-7 h-7" /></span>
          </span>
        )}
      </button>
      {active && <span className="absolute inset-0 text-white/90"><Ring value={duration ? time / duration : 0} size={300} stroke={5} /></span>}
      <span className={`absolute left-2 bottom-2 px-2 py-0.5 rounded-full text-[11.5px] font-semibold text-white bg-black/40 backdrop-blur-sm tabular-nums inline-flex items-center gap-1`}>
        {!active && <Icon name="micOff" className="w-3 h-3" />}
        {fmt(active ? time : duration || 0)}
      </span>
      {active && (
        <button type="button" onClick={changeRate} className="absolute right-2 top-2 h-7 px-2 rounded-full text-[12px] font-bold text-white bg-black/45 backdrop-blur-sm cursor-pointer" aria-label={tr("Скорость воспроизведения")}>
          {rateLabel(rate)}
        </button>
      )}
    </div>
  )
}

// ---------- Геопозиция ----------
const MapView = ({ lat, lon, width, height, className = '' }) => (
  <div className={`relative overflow-hidden bg-[#e8e4da] dark:bg-[#2a2d33] ${className}`} style={{ width, height }}>
    {mapTiles(lat, lon, width, height).map((t) => (
      <img key={t.key} src={t.src} alt="" width={256} height={256} draggable={false} loading="lazy" className="absolute max-w-none" style={{ left: t.left, top: t.top }} />
    ))}
    <svg className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full w-9 h-9 drop-shadow-md" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7z" fill="#e5484d" stroke="#fff" strokeWidth="1.5" />
      <circle cx="12" cy="9" r="2.6" fill="#fff" />
    </svg>
    <span className="absolute right-1 bottom-0.5 text-[9px] text-black/60 bg-white/70 px-1 rounded">© OpenStreetMap</span>
  </div>
)

export const LocationCard = ({ loc, mine, meta }) => {
  const links = mapLinks(loc.lat, loc.lon)
  return (
    <div className="-mx-1.5 -mt-1 mb-0.5 w-[260px] max-w-full">
      <a href={links.yandex} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="block rounded-xl overflow-hidden" aria-label={tr("Открыть на карте")}>
        <MapView lat={loc.lat} lon={loc.lon} width={260} height={150} />
      </a>
      <div className="px-1.5 pt-1.5">
        <p className="font-semibold text-[14px] flex items-center gap-1.5">📍 {loc.title || tr("Геопозиция")}</p>
        <p className={`text-[12px] ${mine ? 'opacity-75' : 'text-muted'}`}>
          {loc.lat.toFixed(5)}, {loc.lon.toFixed(5)}{loc.accuracy ? ` · ${accuracyLabel(loc.accuracy)}` : ''}
        </p>
        <p className="flex items-center gap-2.5 mt-1 text-[12.5px] font-semibold whitespace-nowrap">
          <a href={links.yandex} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={mine ? 'underline' : 'text-accent-ink hover:underline'}>{tr("Яндекс Карты")}</a>
          <a href={links.google} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={mine ? 'underline' : 'text-accent-ink hover:underline'}>Google Maps</a>
          <span className="ml-auto">{meta}</span>
        </p>
      </div>
    </div>
  )
}

export const LocationPicker = ({ open, onClose, onSend }) => {
  const [state, setState] = useState({ busy: true, error: '', pos: null })
  const [title, setTitle] = useState('')
  useEffect(() => {
    if (!open) return
    setTitle('')
    setState({ busy: true, error: '', pos: null })
    if (!navigator.geolocation) {
      setState({ busy: false, error: 'Браузер не умеет определять местоположение', pos: null })
      return
    }
    navigator.geolocation.getCurrentPosition(
      (p) => setState({ busy: false, error: '', pos: { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy } }),
      (e) => setState({ busy: false, error: e.code === 1 ? 'Нет доступа к геопозиции. Разрешите его в настройках браузера.' : 'Не удалось определить местоположение', pos: null }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    )
  }, [open])
  const pos = state.pos
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Отправить геопозицию")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("Отмена")}</Button>
          <Button disabled={!pos} onClick={() => { onSend({ ...pos, title: title.trim() || undefined }); onClose() }}>{tr("Отправить")}</Button>
        </>
      }
    >
      {state.busy ? (
        <div className="py-10 flex flex-col items-center gap-2 text-muted text-[13.5px]"><Spinner />{tr("Определяю местоположение…")}</div>
      ) : state.error ? (
        <p className="text-danger text-[14px] py-4">{state.error}</p>
      ) : (
        <>
          <div className="rounded-2xl overflow-hidden mb-3 flex justify-center bg-hover">
            <MapView lat={pos.lat} lon={pos.lon} width={400} height={200} />
          </div>
          <p className="text-[12.5px] text-muted mb-3">{accuracyLabel(pos.accuracy)}</p>
          <label className="block text-[13px] font-semibold text-muted mb-1.5" htmlFor="loc-title">{tr("Подпись (необязательно)")}</label>
          <input id="loc-title" className={inputClass} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={tr("Например: вход со двора")} />
        </>
      )}
    </Modal>
  )
}

// ---------- Контакт ----------
export const ContactCard = ({ user, mine, meta }) => {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  if (!user) return <p className="italic opacity-70">{tr("Контакт недоступен")}{meta}</p>
  const write = async (e) => {
    e.stopPropagation()
    setBusy(true)
    try {
      const chat = await api.post('/api/chats/direct', { user_id: user.id })
      navigate(`/c/${chat.id}`)
    } catch {
      setBusy(false)
    }
  }
  return (
    <div className="min-w-[230px] py-0.5">
      <div className="flex items-center gap-3">
        <Avatar src={user.avatar} name={user.display_name} id={user.id} size={46} />
        <span className="min-w-0">
          <span className="block font-semibold text-[15px] truncate">{user.display_name}</span>
          <span className={`block text-[12.5px] truncate ${mine ? 'opacity-75' : 'text-muted'}`}>{[user.position, user.department].filter(Boolean).join(' · ') || `@${user.username}`}</span>
        </span>
      </div>
      <div className={`flex items-center gap-2 mt-2 pt-2 border-t ${mine ? 'border-white/25' : 'border-line'}`}>
        <button type="button" onClick={write} disabled={busy} className={`flex-1 h-8 rounded-lg text-[13px] font-semibold cursor-pointer ${mine ? 'bg-white/20 hover:bg-white/30' : 'bg-accent-soft text-accent-ink hover:brightness-95'}`}>
          {busy ? '…' : tr("Написать")}
        </button>
        <span className="shrink-0">{meta}</span>
      </div>
    </div>
  )
}

export const ContactPicker = ({ open, onClose, onPick }) => (
  <Modal open={open} onClose={onClose} title={tr("Поделиться контактом")}>
    {open && (
      <UserPicker
        single
        selected={[]}
        onToggle={(u) => {
          onPick(u)
          onClose()
        }}
      />
    )}
  </Modal>
)
