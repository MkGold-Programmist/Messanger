import TabArt from '../ui/TabArt'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { deadlineLabel, deadlinePresets, fileSize, scheduleLabel, schedulePresets } from '../../lib/format'
import { Avatar, IconButton } from '../ui/kit'
import { useApp } from '../../context/AppContext'
import { DLP_LABELS, scanSensitive } from '../../lib/dlp'
import { shortPreview } from '../../lib/rich'
import Icon from '../ui/Icon'
import { ContactPicker, LocationPicker, RoundRecorder } from './RichMedia'
import { cancelDraft, flushDraft, loadQuickReplies, nowMs, slashQuery, syncDraft } from '../../lib/extras'
import HScroll from '../ui/HScroll'
import { pushRecentSticker } from '../../lib/stickers'
import { MAX_UPLOAD_MB } from '../../lib/files'
import { WORK_TEMPLATES, appendTemplate } from '../../lib/workTemplates'
import './composerStudio.css'

const MediaPanel = lazy(() => import('./MediaPanel'))
const EmojiPanel = lazy(() => import('./EmojiPanel'))


const KIND_LABEL = { approve: 'Запрос согласования', ack: 'Запрос ознакомления', task: 'Поручение' }

// Выбор визы или поручения: тип, исполнитель (для поручения в группе) и срок.
const VisaPicker = ({ initialKind, members, isGroup, meId, onPick, onClose }) => {
  const [kind, setKind] = useState(initialKind || 'approve')
  const [assignee, setAssignee] = useState(null)
  const people = members.filter((m) => m.id !== meId)
  const needAssignee = kind === 'task' && isGroup
  return (
    <div className="px-3 pt-3 pb-1 border-b border-line animate-fade">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[13px] font-bold">{kind === 'task' ? 'Поручение' : 'Виза на сообщение'}</p>
        <button type="button" onClick={onClose} className="text-[13px] text-muted hover:text-fg cursor-pointer">Закрыть</button>
      </div>
      <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-raised mb-2.5" role="radiogroup">
        {[['approve', 'Согласовать'], ['ack', 'Ознакомиться'], ['task', 'Поручить']].map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
            className={`h-8 rounded-lg text-[13px] font-semibold cursor-pointer transition ${kind === k ? 'bg-panel shadow-[var(--bubble-shadow)] text-fg' : 'text-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {needAssignee && (
        <>
          <p className="text-[12px] text-muted mb-1.5">Исполнитель</p>
          <HScroll className="-mx-1" innerClassName="gap-1.5 pb-2 px-1">
            {people.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setAssignee(p)}
                className={`shrink-0 flex items-center gap-1.5 h-8 pl-1 pr-3 rounded-full border text-[13px] font-semibold cursor-pointer transition ${assignee?.id === p.id ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line hover:bg-hover'}`}
              >
                <Avatar src={p.avatar} name={p.display_name} id={p.id} size={24} />
                {p.display_name.split(' ')[0]}
              </button>
            ))}
          </HScroll>
        </>
      )}
      <p className="text-[12px] text-muted mb-1.5">{needAssignee && !assignee ? 'Сначала выберите исполнителя' : 'Срок'}</p>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {deadlinePresets().map((p) => (
          <button
            key={p.label}
            type="button"
            disabled={needAssignee && !assignee}
            onClick={() => onPick({ kind, deadline: p.value, assignee: kind === 'task' ? assignee : null })}
            className="h-8 px-3 rounded-full border border-line text-[13px] font-semibold hover:border-accent hover:text-accent-ink cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}

// «Отправить позже»: быстрые варианты и точная дата.
const SchedulePicker = ({ onPick, onClose, onSilent, peerAway }) => {
  const [custom, setCustom] = useState('')
  return (
    <div className="px-3 pt-3 pb-2 border-b border-line animate-fade">
      {onSilent && (
        <button
          type="button"
          onClick={onSilent}
          className="w-full mb-3 flex items-center gap-3 p-2 rounded-xl hover:bg-hover text-left cursor-pointer"
        >
          <span className="w-9 h-9 rounded-full bg-accent-soft text-accent-ink grid place-items-center shrink-0"><Icon name="bellOff" className="w-[18px] h-[18px]" /></span>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold">Отправить без звука</span>
            <span className="block text-[12px] text-muted">Придёт сразу, но без уведомления — для нерабочих мелочей и поздних сообщений.</span>
          </span>
        </button>
      )}
      {peerAway?.at && (
        <button
          type="button"
          onClick={() => onPick(new Date(peerAway.at))}
          className="w-full mb-3 flex items-center gap-3 p-2 rounded-xl bg-accent-soft/60 hover:bg-accent-soft text-left cursor-pointer"
        >
          <span className="w-9 h-9 rounded-full bg-accent text-accent-fg grid place-items-center shrink-0"><Icon name="sunrise" className="w-[18px] h-[18px]" /></span>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold">Когда {peerAway.name} начнёт работу</span>
            <span className="block text-[12px] text-muted">{scheduleLabel(peerAway.at)} по вашему времени — первым сообщением в начале дня, без ночных уведомлений.</span>
          </span>
        </button>
      )}
      <div className="flex items-center justify-between mb-2">
        <p className="text-[13px] font-bold flex items-center gap-1.5"><Icon name="timer" className="w-4 h-4 text-accent-ink" /> Отправить позже</p>
        <button type="button" onClick={onClose} className="text-[13px] text-muted hover:text-fg cursor-pointer">Закрыть</button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {schedulePresets().map((p) => (
          <button key={p.label} type="button" onClick={() => onPick(p.value)} className="h-8 px-3 rounded-full border border-line text-[13px] font-semibold hover:border-accent hover:text-accent-ink cursor-pointer">
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex gap-2 mt-2">
        <input
          type="datetime-local"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          className="flex-1 h-9 px-2.5 rounded-lg bg-raised border border-line text-[13px] outline-none focus:border-accent"
          aria-label="Дата и время отправки"
        />
        <button
          type="button"
          disabled={!custom || new Date(custom) <= new Date()}
          onClick={() => onPick(new Date(custom))}
          className="h-9 px-3 rounded-lg bg-accent text-accent-fg text-[13px] font-semibold disabled:opacity-40 cursor-pointer"
        >
          Запланировать
        </button>
      </div>
    </div>
  )
}

const fmtSec = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

// Запись голосового сообщения через MediaRecorder.
const useRecorder = (onDone, onError, transcribe = false) => {
  const [state, setState] = useState({ recording: false, seconds: 0, level: 0 })
  const rec = useRef(null)
  const starting = useRef(false)
  const wanted = useRef(null) // остановку попросили, пока браузер ещё включал микрофон

  const stop = (send) => {
    const r = rec.current
    if (!r) {
      if (starting.current) wanted.current = send
      return
    }
    r.send = send
    if (r.recorder.state !== 'inactive') r.recorder.stop()
  }

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError('Браузер не поддерживает запись звука')
      return
    }
    if (starting.current || rec.current) return
    starting.current = true
    wanted.current = null
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true } })
      const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || ''
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined)
      const chunks = []
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      ctx.createMediaStreamSource(stream).connect(analyser)
      const buf = new Uint8Array(analyser.frequencyBinCount)
      const startedAt = Date.now()
      // Расшифровка речи средствами браузера — параллельно с записью (если включил администратор).
      const SR = transcribe && (window.SpeechRecognition || window.webkitSpeechRecognition)
      let recog = null
      const heard = []
      let recogDone = Promise.resolve()
      if (SR) {
        try {
          recog = new SR()
          recog.lang = 'ru-RU'
          recog.continuous = true
          recog.interimResults = false
          recog.onresult = (ev) => {
            for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) heard.push(ev.results[i][0].transcript.trim())
          }
          recogDone = new Promise((resolve) => {
            recog.onend = resolve
            recog.onerror = resolve
          })
          recog.start()
        } catch {
          recog = null
        }
      }
      const tick = setInterval(() => {
        analyser.getByteFrequencyData(buf)
        const level = buf.reduce((a, b) => a + b, 0) / buf.length / 255
        const seconds = Math.floor((Date.now() - startedAt) / 1000)
        setState({ recording: true, seconds, level })
        if (seconds >= 180) stop(true) // лимит 3 минуты (~1 МБ)
      }, 120)
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      recorder.onstop = () => {
        clearInterval(tick)
        stream.getTracks().forEach((t) => t.stop())
        ctx.close()
        const send = rec.current?.send
        rec.current = null
        setState({ recording: false, seconds: 0, level: 0 })
        if (recog) {
          try {
            recog.stop()
          } catch {
            /* уже остановлено */
          }
        }
        if (send && chunks.length) {
          const type = recorder.mimeType || 'audio/webm'
          const ext = type.includes('mp4') ? 'm4a' : 'webm'
          const file = new File(chunks, `voice-${Date.now()}.${ext}`, { type: type.split(';')[0] })
          // Ждём последние распознанные фразы, но не дольше 1,5 с.
          Promise.race([recogDone, new Promise((r) => setTimeout(r, 1500))]).then(() => onDone(file, heard.join(' ').trim()))
        }
      }
      rec.current = { recorder }
      recorder.start(250)
      setState({ recording: true, seconds: 0, level: 0 })
      starting.current = false
      if (wanted.current !== null) stop(wanted.current)
    } catch {
      starting.current = false
      onError('Нет доступа к микрофону. Разрешите его в настройках браузера.')
    }
  }

  return { ...state, start, stop, isActive: () => !!rec.current }
}

// Подсказки @упоминаний: «@ма» → Мария, Максим… В группах админ может позвать всех через @all.
const mentionQuery = (text, caret) => {
  const m = /(^|\s)@([\p{L}\d_.]{0,32})$/u.exec(text.slice(0, caret))
  return m ? { q: m[2].toLowerCase(), start: caret - m[2].length - 1 } : null
}

const MentionList = ({ items, active, onPick }) => (
  <div className="absolute bottom-full left-2 sm:left-4 mb-2 z-20 w-72 max-h-64 overflow-y-auto py-1.5 rounded-2xl glass-strong border border-glass animate-pop" role="listbox" aria-label="Упомянуть">
    {items.map((u, i) => (
      <button
        key={u.id}
        type="button"
        role="option"
        aria-selected={i === active}
        onPointerDown={(e) => { e.preventDefault(); onPick(u) }}
        className={`w-full flex items-center gap-3 px-3 py-2 text-left cursor-pointer ${i === active ? 'bg-hover' : 'hover:bg-hover'}`}
      >
        {u.all ? (
          <span className="w-8 h-8 rounded-full bg-accent text-accent-fg grid place-items-center shrink-0"><Icon name="megaphone" className="w-4 h-4" /></span>
        ) : (
          <Avatar src={u.avatar} name={u.display_name} id={u.id} size={32} online={u.online} />
        )}
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold truncate">{u.display_name}</span>
          <span className="block text-[12px] text-muted truncate">{u.all ? 'уведомит каждого, даже без звука' : `@${u.username}`}</span>
        </span>
      </button>
    ))}
  </div>
)

const QuickReplyList = ({ items, active, onPick, empty }) => (
  <div className="absolute bottom-full left-2 sm:left-4 mb-2 z-20 w-80 max-w-[calc(100%-1rem)] max-h-72 overflow-y-auto py-1.5 rounded-2xl glass-strong border border-glass animate-pop" role="listbox" aria-label="Быстрые ответы">
    <p className="px-3 pt-0.5 pb-1 text-[13px] font-bold text-muted">Быстрые ответы</p>
    {items.length === 0 && <p className="px-3 py-2 text-[13px] text-muted">{empty}</p>}
    {items.map((q, i) => (
      <button
        key={q.id}
        type="button"
        role="option"
        aria-selected={i === active}
        onPointerDown={(e) => { e.preventDefault(); onPick(q) }}
        className={`w-full flex items-start gap-2.5 px-3 py-2 text-left cursor-pointer ${i === active ? 'bg-hover' : 'hover:bg-hover'}`}
      >
        <span className="shrink-0 mt-0.5 px-1.5 rounded-md bg-accent-soft text-accent-ink text-[12.5px] font-bold">/{q.shortcut}</span>
        <span className="min-w-0 text-[13px] text-muted line-clamp-2">{q.company && <span className="mr-1" title="Шаблон компании">🏢</span>}{q.text}</span>
      </button>
    ))}
  </div>
)

const Composer = ({
  chatId,
  replyTo,
  editing,
  onCancel,
  onSend,
  onEdit,
  onTyping,
  onPoll,
  onChecklist,
  attachFile,
  setAttachFile,
  disabledReason,
  allowVisa,
  isGroup,
  members = [],
  meId,
  onError,
  secret = false,
  onEditLast,
  peerAway,
  canMentionAll = false,
  slowUntil = null,
  onSticker,
  onGif,
  onLocation,
  onContact,
  serverDraft = null,
  serverDraftAt = null,
  insert = null,
  topicLabel = null,
}) => {
  const [text, setText] = useState('')
  const [confidential, setConfidential] = useState(false)
  const [panel, setPanel] = useState(null) // emoji | visa | task | schedule | menu
  const [visa, setVisa] = useState(null)
  const [urgent, setUrgent] = useState(false)
  const [dlp, setDlp] = useState(null)
  const [mention, setMention] = useState(null) // { q, start }
  const [mentionIdx, setMentionIdx] = useState(0)
  const [clock, setClock] = useState(() => Date.now())
  const [mediaTab, setMediaTab] = useState('emoji')
  const [slash, setSlash] = useState(null) // строка после «/»
  const [slashIdx, setSlashIdx] = useState(0)
  const [replies, setReplies] = useState([])
  const [sheet, setSheet] = useState(null) // round | location | contact
  const { workspace } = useApp()
  const dlpMode = workspace?.dlp_mode || 'warn'
  const areaRef = useRef(null)
  const fileRef = useRef(null)
  const lastTyping = useRef(0)
  const pressTimer = useRef(null)
  const sendGesture = useRef(false)
  const plusRef = useRef(null)
  const menuRef = useRef(null)
  useEffect(() => () => clearTimeout(pressTimer.current), [])
  useEffect(() => {
    if (panel !== 'menu') return
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true })
    const escape = e => {
      if (e.key === 'Escape') { e.preventDefault(); setPanel(null); plusRef.current?.focus() }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [panel])
  // На телефоне после отпускания пальца браузер досылает «click» туда же, где была кнопка
  // отправки, а там уже кнопка микрофона — и запись голосового включалась сама.
  const sentAt = useRef(0)
  const afterSend = () => Date.now() - sentAt.current < 700
  const caretRef = useRef(null)
  const draftKey = `bastion.draft.${meId}.${chatId}`
  const beforeEditing = useRef('')
  const preview = useMemo(() => (attachFile?.type.startsWith('image/') ? URL.createObjectURL(attachFile) : null), [attachFile])
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  const recorder = useRecorder((file, transcript) => onSend({ text: transcript ? `📝 ${transcript}` : '', file, confidential: false }), onError, !!workspace?.transcribe_enabled && !secret)

  // Голосовое удержанием, как в Telegram: держите микрофон и говорите, отпустили — отправилось.
  // Вверх — «замок» (запись идёт без пальца), влево — отмена. Короткое касание тоже включает запись без пальца.
  const [hold, setHold] = useState(null) // { dx, dy }, пока палец на микрофоне
  const holdOff = useRef(null)
  useEffect(() => () => holdOff.current?.(), [])
  const micDown = (e) => {
    if (e.button !== 0 || afterSend() || recorder.recording) return
    e.preventDefault()
    const h = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId }
    const off = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      holdOff.current = null
      setHold(null)
    }
    const move = (ev) => {
      if (ev.pointerId !== h.id) return
      const dx = Math.min(0, ev.clientX - h.x)
      const dy = Math.min(0, ev.clientY - h.y)
      if (dy < -70) {
        navigator.vibrate?.(10)
        off() // замок
      } else if (dx < -110) {
        off()
        recorder.stop(false)
      } else setHold({ dx, dy })
    }
    const up = (ev) => {
      if (ev.pointerId !== h.id) return
      off()
      if (ev.type === 'pointerup' && Date.now() - h.t > 350) recorder.stop(true)
    }
    holdOff.current?.()
    holdOff.current = off
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    setHold({ dx: 0, dy: 0 })
    recorder.start()
  }

  // Медленный режим: обратный отсчёт до следующего сообщения.
  const slowLeft = slowUntil ? Math.max(0, Math.ceil((slowUntil - clock) / 1000)) : 0
  useEffect(() => {
    if (!slowUntil || slowUntil <= Date.now()) return
    setClock(Date.now())
    const t = setInterval(() => {
      setClock(Date.now())
      if (Date.now() >= slowUntil) clearInterval(t)
    }, 1000)
    return () => clearInterval(t)
  }, [slowUntil])

  // Черновики для каждого чата — как в Telegram.
  // Черновик: берём более свежий — локальный или пришедший с другого устройства.
  // Серверный черновик читаем только при открытии чата — дальше главнее поле ввода.
  const remoteDraft = useRef(null)
  const touched = useRef(false) // человек уже печатал в этом чате
  useEffect(() => {
    remoteDraft.current = { text: serverDraft, at: serverDraftAt }
  })
  useEffect(() => {
    const { text: serverDraft, at: serverDraftAt } = remoteDraft.current || {}
    let local = ''
    let localAt = 0
    try {
      if (secret) {
        // В старых версиях черновики секретных чатов оставались на диске.
        localStorage.removeItem(`bastion.draft.${chatId}`)
        localStorage.removeItem(`bastion.draft.${chatId}.at`)
      } else {
        local = localStorage.getItem(draftKey) || ''
        localAt = Number(localStorage.getItem(`${draftKey}.at`) || 0)
      }
    } catch { /* приватный режим */ }
    const remoteAt = serverDraftAt ? Date.parse(serverDraftAt) : 0
    // Пустое поле после отправки помнит время очистки, поэтому устаревший серверный черновик
    // (из списка чатов, загруженного раньше) не вернётся.
    setText(!secret && serverDraft && remoteAt > localAt ? serverDraft : local)
    setSlash(null)
    setConfidential(false)
    setVisa(null)
    setPanel(null)
    touched.current = false
    // serverDraft читаем только при открытии чата — дальше поле ввода главнее.
  }, [draftKey, chatId, secret])

  // Список чатов (а с ним серверный черновик) мог прийти уже после открытия чата —
  // например, при открытии по ссылке. Подставляем, пока человек сам ничего не набрал.
  useEffect(() => {
    if (secret || confidential || touched.current || !serverDraft || editing) return
    let localAt = 0
    try {
      if (localStorage.getItem(draftKey)) return
      localAt = Number(localStorage.getItem(`${draftKey}.at`) || 0)
    } catch { /* приватный режим */ }
    if ((serverDraftAt ? Date.parse(serverDraftAt) : 0) > localAt) setText((cur) => cur || serverDraft)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverDraft, serverDraftAt])

  useEffect(() => () => flushDraft(chatId), [chatId])

  // Редактирование подменяет поле текстом сообщения. Как бы оно ни закончилось
  // (сохранили, Esc, крестик) — возвращаем в поле собственный черновик, а не старый текст.
  const wasEditing = useRef(false)
  useEffect(() => {
    if (editing) {
      if (!wasEditing.current) beforeEditing.current = text
      wasEditing.current = true
      setText(editing.text || '')
      areaRef.current?.focus()
    } else if (wasEditing.current) {
      wasEditing.current = false
      setText(beforeEditing.current)
      beforeEditing.current = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  useEffect(() => {
    if (replyTo) areaRef.current?.focus()
  }, [replyTo])

  const storeDraft = (value, sync = true) => {
    try {
      if (value) {
        localStorage.setItem(draftKey, value)
        localStorage.setItem(`${draftKey}.at`, String(nowMs()))
      } else {
        localStorage.removeItem(draftKey)
        localStorage.setItem(`${draftKey}.at`, String(nowMs())) // «очищено в это время»
      }
    } catch { /* ignore */ }
    if (sync) syncDraft(chatId, value)
  }

  const saveDraft = (value, sync = true) => {
    if (!secret && !confidential && !editing) storeDraft(value, sync)
  }

  const togglePrivacy = () => {
    if (!secret && !editing) {
      storeDraft(confidential ? text : '')
      if (!confidential) flushDraft(chatId)
    }
    setConfidential((v) => !v)
  }

  // Текст, подготовленный снаружи (например, черновик от ИИ-помощника).
  const insertN = insert?.n
  useEffect(() => {
    if (!insertN) return
    setText(insert.text)
    saveDraft(insert.text)
    requestAnimationFrame(() => areaRef.current?.focus())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insertN])

  useEffect(() => {
    if (!panel) return
    const onKey = (e) => e.key === 'Escape' && setPanel(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panel])

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const slashItems = useMemo(() => {
    if (slash === null) return []
    return replies.filter((q) => q.shortcut.toLowerCase().startsWith(slash) || (slash.length > 1 && q.text.toLowerCase().includes(slash))).slice(0, 8)
  }, [slash, replies])

  const pickReply = (q) => {
    setText(q.text)
    saveDraft(q.text)
    setSlash(null)
    caretRef.current = q.text.length
  }

  const mentionItems = useMemo(() => {
    if (!mention || !isGroup) return []
    const q = mention.q
    const people = members
      .filter((m) => m.id !== meId && m.username)
      .filter((m) => !q || m.username.toLowerCase().startsWith(q) || m.display_name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)))
      .slice(0, 6)
    const all = canMentionAll && (!q || 'all'.startsWith(q) || 'все'.startsWith(q))
      ? [{ id: '@all', all: true, username: 'all', display_name: 'Все участники' }]
      : []
    return [...all, ...people]
  }, [mention, members, meId, isGroup, canMentionAll])

  const pickMention = (u) => {
    const el = areaRef.current
    const caret = el?.selectionStart ?? text.length
    const next = `${text.slice(0, mention.start)}@${u.username} ${text.slice(caret)}`
    setText(next)
    saveDraft(next)
    setMention(null)
    caretRef.current = mention.start + u.username.length + 2
  }

  // Курсор после вставки упоминания ставим сразу после рендера, до следующего нажатия клавиши.
  useLayoutEffect(() => {
    const pos = caretRef.current
    if (pos == null) return
    caretRef.current = null
    areaRef.current?.focus()
    areaRef.current?.setSelectionRange(pos, pos)
  }, [text])

  const change = (e) => {
    setText(e.target.value)
    if (!editing && !secret) {
      const sq = slashQuery(e.target.value, e.target.selectionStart ?? e.target.value.length)
      if (sq !== null && slash === null) loadQuickReplies().then(setReplies)
      if (sq !== slash) setSlashIdx(0)
      setSlash(sq)
    }
    if (isGroup) {
      const next = mentionQuery(e.target.value, e.target.selectionStart ?? e.target.value.length)
      setMention(next)
      if (next?.q !== mention?.q) setMentionIdx(0)
    }
    if (dlp) setDlp(null)
    touched.current = true
    saveDraft(e.target.value)
    const now = nowMs()
    if (e.target.value && now - lastTyping.current > 4000) {
      lastTyping.current = now
      onTyping()
    }
  }

  const scheduleLock = useRef(false)
  const submit = async (scheduledAt, opts = {}) => {
    if (scheduleLock.current) return
    sentAt.current = nowMs()
    const clean = text.trim()
    if (editing) {
      if (clean && clean !== editing.text) onEdit(editing, clean)
      else onCancel()
      setText('')
      return
    }
    if (!clean && !attachFile) return
    if (attachFile && attachFile.size > MAX_UPLOAD_MB * 1024 * 1024) { onError(`Файл больше ${MAX_UPLOAD_MB} МБ`); return }
    if (slowLeft && !scheduledAt) return
    const asConfidential = opts.confidential ?? confidential
    // Страж утечек: карта, счёт, пароль, ключ… — спросим до отправки, а не после.
    const findings = secret || asConfidential || dlpMode === 'off' || opts.dlpAck ? [] : scanSensitive(clean)
    if (findings.length) {
      setDlp({ findings, scheduledAt })
      return
    }
    const payload = { text: clean, file: attachFile, confidential: asConfidential, visa, scheduledAt, urgent, silent: !!opts.silent, dlpAck: !!opts.dlpAck }
    if (scheduledAt) {
      scheduleLock.current = true
      try { if (await onSend(payload) !== true) return } finally { scheduleLock.current = false }
    } else onSend(payload)
    setMention(null)
    setUrgent(false)
    setDlp(null)
    setText('')
    cancelDraft(chatId)
    saveDraft('', false) // сервер сам очистит черновик при отправке
    setSlash(null)
    setAttachFile(null)
    setConfidential(false)
    setVisa(null)
    setPanel(null)
    lastTyping.current = 0
  }

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing) return
    const shortcut = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && { KeyB: '**', KeyI: '_' }[e.code]
    if (shortcut) {
      e.preventDefault()
      insertFormat(shortcut)
      return
    }
    if (slash !== null && slashItems.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : slashItems.length - 1)) % slashItems.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pickReply(slashItems[Math.min(slashIdx, slashItems.length - 1)])
        return
      }
    }
    if (slash !== null && e.key === 'Escape') {
      e.preventDefault()
      setSlash(null)
      return
    }
    if (mentionItems.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : mentionItems.length - 1)) % mentionItems.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pickMention(mentionItems[Math.min(mentionIdx, mentionItems.length - 1)])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMention(null)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
    if (e.key === 'Escape') {
      if (panel) setPanel(null)
      else if (editing || replyTo) onCancel()
    }
    if (e.key === 'ArrowUp' && !text && !editing && onEditLast) {
      e.preventDefault()
      onEditLast()
    }
  }

  const onPaste = (e) => {
    const file = [...(e.clipboardData?.files || [])][0]
    if (file) {
      e.preventDefault()
      setAttachFile(file)
    }
  }

  // Эмодзи встаёт туда, где курсор (а не в конец), и курсор остаётся после него.
  const insertEmoji = (e) => {
    const el = areaRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const next = text.slice(0, start) + e + text.slice(end)
    setText(next)
    touched.current = true
    saveDraft(next)
    requestAnimationFrame(() => {
      if (!el) return
      // На телефоне не открываем клавиатуру — она закрыла бы панель эмодзи.
      if (!window.matchMedia?.('(pointer: coarse)').matches) el.focus({ preventScroll: true })
      el.setSelectionRange(start + e.length, start + e.length)
    })
  }

  const insertFormat = (wrap, close = wrap) => {
    const el = areaRef.current
    if (!el) return
    const { selectionStart: a, selectionEnd: b } = el
    const next = text.slice(0, a) + wrap + text.slice(a, b) + close + text.slice(b)
    setText(next)
    saveDraft(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(a + wrap.length, b + wrap.length)
    })
  }

  if (disabledReason) {
    return (
      <div className="px-4 py-4 text-center text-sm text-muted glass border-t border-glass safe-bottom flex items-center justify-center gap-2">
        <Icon name="lock" className="w-4 h-4" /> {disabledReason}
      </div>
    )
  }

  const banner = editing || replyTo
  const hasContent = text.trim() || attachFile
  const applyTemplate = (template) => {
    const next = appendTemplate(text, template.text)
    setText(next)
    touched.current = true
    saveDraft(next)
    requestAnimationFrame(() => areaRef.current?.focus({ preventScroll: true }))
  }
  const menuItems = [
    { id:'file', group:'Вложения', icon:'file', label:'Файл или фото', hint:'Документы, изображения', run:'file' },
    onLocation && { id:'location', group:'Вложения', icon:'location', label:'Геопозиция', hint:'Поделиться местом', run:()=>setSheet('location') },
    onContact && { id:'contact', group:'Вложения', icon:'contact', label:'Контакт коллеги', hint:'Карточка сотрудника', run:()=>setSheet('contact') },
    onPoll && { id:'poll', group:'Работа в команде', icon:'chart', label:'Опрос', hint:'Собрать мнения и выбрать решение', run:onPoll },
    onChecklist && { id:'checklist', group:'Работа в команде', icon:'tasks', label:'Чек-лист', hint:'Список действий для команды', run:onChecklist },
    allowVisa && { id:'visa', group:'Работа в команде', icon:'stamp', label:'Согласование', hint:'Виза или ознакомление', run:()=>setPanel('visa') },
    allowVisa && { id:'task', group:'Работа в команде', icon:'check', label:'Поручение', hint:'Исполнитель и срок', run:()=>setPanel('task') },
    { id:'templates', group:'Работа в команде', icon:'edit', label:'Рабочие шаблоны', hint:'Отчёт, встреча, проблема, передача', run:()=>setPanel('templates') },
    { id:'privacy', group:'Режим отправки', icon:'lock', label:'Конфиденциально', hint:confidential?'Включено':'Только для глаз', active:confidential, run:togglePrivacy },
    { id:'schedule', group:'Режим отправки', icon:'timer', label:'Отправить позже', hint:'Выбрать дату и время', run:()=>setPanel('schedule') },
    { id:'urgent', group:'Режим отправки', icon:'bell', label:'Срочно', hint:urgent?'Включено':'Уведомление вне рабочего времени', active:urgent, run:()=>setUrgent(v=>!v) },
  ].filter(Boolean)
  const menuGroups = [...new Set(menuItems.map(m=>m.group))]

  // Native click handles keyboard/assistive technology; pointer gesture only suppresses long press.
  const cancelSendPress = () => {
    clearTimeout(pressTimer.current)
    pressTimer.current = null
    sendGesture.current = false
  }
  const sendPressStart = (e) => {
    if (e.button !== 0) return
    cancelSendPress()
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null
      sendGesture.current = true
      if (hasContent) setPanel('schedule')
    }, 500)
  }
  const sendClick = (e) => {
    const held = sendGesture.current
    cancelSendPress()
    if (!held || e.detail === 0) submit()
  }

  return (
    <div className="relative px-2 sm:px-4 pt-2 pb-2.5 safe-bottom">
      <div className="max-w-3xl mx-auto">
        {!panel && slash !== null && (
          <QuickReplyList
            items={slashItems}
            active={Math.min(slashIdx, Math.max(0, slashItems.length - 1))}
            onPick={pickReply}
            empty={replies.length ? 'Нет совпадений' : 'Пока пусто — добавьте шаблоны в Настройках → Быстрые ответы'}
          />
        )}
        {!panel && mentionItems.length > 0 && <MentionList items={mentionItems} active={Math.min(mentionIdx, mentionItems.length - 1)} onPick={pickMention} />}
        {panel === 'menu' && (
          <>
            <div className="fixed inset-0 z-10" onClick={()=>{setPanel(null);plusRef.current?.focus()}}/>
            <div ref={menuRef} id="cw-composer-actions" className="cw-action-menu glass-strong border border-glass" role="region" aria-label="Действия в чате">
              <header><div><strong>Добавить в разговор</strong><p>Всё для работы и общения</p></div><button type="button" onClick={()=>{setPanel(null);plusRef.current?.focus()}} aria-label="Закрыть действия"><Icon name="x" className="w-4 h-4"/></button></header>
              <div className="cw-action-scroll">{menuGroups.map(group=><section key={group}><h3>{group}</h3>{menuItems.filter(m=>m.group===group).map(m=><button key={m.id} type="button" className="cw-action-item" aria-pressed={m.active===undefined?undefined:m.active} onClick={()=>{setPanel(null);if(m.run==='file')fileRef.current?.click();else m.run()}}><span className="cw-action-icon"><Icon name={m.icon} className="w-[19px] h-[19px]"/></span><span className="cw-action-copy"><strong>{m.label}</strong><small>{m.hint}</small></span>{m.active&&<Icon name="check" className="w-4 h-4 text-accent-ink"/>}</button>)}</section>)}</div>
            </div>
          </>
        )}
        {panel === 'templates' && (
          <div className="cw-action-menu glass-strong border border-glass" role="region" aria-label="Рабочие шаблоны">
            <header><div><strong>Рабочие шаблоны</strong><p>Добавляются в черновик, не отправляются сразу</p></div><button type="button" aria-label="Закрыть шаблоны" onClick={()=>setPanel(null)}><Icon name="x" className="w-4 h-4"/></button></header>
            <div className="cw-action-scroll">{WORK_TEMPLATES.map(t=><button key={t.id} type="button" className="cw-action-item" onClick={()=>{applyTemplate(t);setPanel(null)}}><span className="cw-action-icon"><Icon name="edit" className="w-5 h-5"/></span><span className="cw-action-copy"><strong>{t.label}</strong><small>{t.description}</small></span></button>)}</div>
          </div>
        )}
        <div className="composer-box glass-strong rounded-[24px] border border-glass overflow-hidden">
          {banner && (
            <div className="flex items-center gap-3 px-3 pt-2.5">
              <Icon name={editing ? 'edit' : 'reply'} className="w-5 h-5 text-accent-ink shrink-0" />
              <div className="flex-1 min-w-0 border-l-2 border-accent pl-2.5">
                <p className="text-[13px] font-bold text-accent-ink truncate">
                  {editing ? 'Редактирование' : banner._fromChat ? `Лично · ${banner.sender?.display_name || ''} в «${banner._fromChat}»` : `${banner._quote ? 'Цитата' : 'Ответ'} ${banner.sender?.display_name || ''}`}
                </p>
                <p className="text-[13px] text-muted truncate">{banner._quote ? `«${banner._quote}»` : shortPreview(banner)}</p>
              </div>
              <IconButton icon="x" label="Отменить" onClick={onCancel} className="w-8 h-8" size="w-4 h-4" />
            </div>
          )}
          {attachFile && (
            <div className="flex items-center gap-3 px-3 pt-2.5">
              {preview ? (
                <img src={preview} alt="" className="w-11 h-11 rounded-lg object-cover" />
              ) : (
                <span className="w-11 h-11 rounded-lg bg-accent-soft text-accent-ink grid place-items-center"><Icon name="file" /></span>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{attachFile.name}</p>
                <p className="text-xs text-muted">{fileSize(attachFile.size)}</p>
              </div>
              <IconButton icon="x" label="Убрать файл" onClick={() => setAttachFile(null)} className="w-8 h-8" size="w-4 h-4" />
            </div>
          )}
          {slowLeft > 0 && !editing && (
            <p className="flex items-center gap-2 px-3 pt-2.5 text-[13px] text-muted" role="status">
              <Icon name="timer" className="w-4 h-4 text-accent-ink" />
              <span className="flex-1">Медленный режим: следующее сообщение через <b className="tabular-nums text-fg">{fmtSec(slowLeft)}</b>. Можно отложить отправку.</span>
            </p>
          )}
          {peerAway && !urgent && !editing && (
            <p className="flex items-center gap-2 px-3 pt-2.5 text-[13px] text-muted">
              <span>🌙</span>
              <span className="flex-1">{peerAway.name} сейчас не работает (до {peerAway.back}) — уведомление не придёт до начала рабочего дня.</span>
              {peerAway.at && hasContent && !attachFile && (
                <button type="button" onClick={() => submit(new Date(peerAway.at))} className="font-semibold text-accent-ink hover:underline cursor-pointer shrink-0" title={`Отправить ${scheduleLabel(peerAway.at)}`}>
                  🌅 К началу дня
                </button>
              )}
              <button type="button" onClick={() => setUrgent(true)} className="font-semibold text-accent-ink hover:underline cursor-pointer shrink-0">⚡ Срочно</button>
            </p>
          )}
          {dlp && (
            <div className="mx-2 mt-2 p-3 rounded-xl border border-accent/40 bg-accent-soft animate-pop" role="alert">
              <p className="flex items-start gap-2 text-[13.5px] leading-snug">
                <Icon name="shield" className="w-5 h-5 text-accent-ink shrink-0" />
                <span>
                  <b>Похоже, в сообщении {dlp.findings.map((f) => DLP_LABELS[f]).join(', ')}.</b>{' '}
                  {dlpMode === 'block'
                    ? 'Политика компании разрешает отправить такое только как конфиденциальное.'
                    : 'Отправьте его как конфиденциальное: оно откроется по нажатию, его нельзя переслать, а каждое открытие попадёт в журнал.'}
                </span>
              </p>
              <div className="flex flex-wrap gap-2 mt-2.5">
                <button type="button" onClick={() => submit(dlp.scheduledAt, { confidential: true })} className="h-8 px-3 rounded-lg bg-accent text-accent-fg text-[13px] font-semibold cursor-pointer inline-flex items-center gap-1.5">
                  <Icon name="lock" className="w-4 h-4" /> Отправить конфиденциально
                </button>
                {dlpMode !== 'block' && (
                  <button type="button" onClick={() => submit(dlp.scheduledAt, { dlpAck: true })} className="h-8 px-3 rounded-lg border border-line bg-panel text-[13px] font-semibold cursor-pointer">
                    Всё равно отправить
                  </button>
                )}
                <button type="button" onClick={() => { setDlp(null); areaRef.current?.focus() }} className="h-8 px-3 rounded-lg text-[13px] font-semibold text-muted hover:text-fg cursor-pointer">
                  Исправить
                </button>
              </div>
            </div>
          )}
          {(visa || confidential || urgent) && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
              {visa && (
                <span className="inline-flex items-center gap-1.5 h-7 pl-2 pr-1 rounded-full bg-accent-soft text-accent-ink text-[12.5px] font-semibold">
                  <Icon name={visa.kind === 'task' ? 'check' : 'stamp'} className="w-3.5 h-3.5" />
                  {KIND_LABEL[visa.kind]}
                  {visa.assignee ? ` → ${visa.assignee.display_name.split(' ')[0]}` : ''}
                  {visa.deadline ? `, ${deadlineLabel(visa.deadline.toISOString())}` : ''}
                  <button type="button" onClick={() => setVisa(null)} className="w-5 h-5 grid place-items-center rounded-full hover:bg-accent/15 cursor-pointer" aria-label="Убрать">
                    <Icon name="x" className="w-3 h-3" />
                  </button>
                </span>
              )}
              {urgent && (
                <span className="inline-flex items-center gap-1.5 h-7 pl-2 pr-1 rounded-full bg-accent text-accent-fg text-[12.5px] font-semibold">
                  ⚡ Срочно
                  <button type="button" onClick={() => setUrgent(false)} className="w-5 h-5 grid place-items-center rounded-full hover:bg-white/20 cursor-pointer" aria-label="Убрать">
                    <Icon name="x" className="w-3 h-3" />
                  </button>
                </span>
              )}
              {confidential && (
                <span className="inline-flex items-center gap-1.5 h-7 pl-2 pr-1 rounded-full bg-fg text-panel text-[12.5px] font-semibold">
                  <Icon name="lock" className="w-3.5 h-3.5" /> Только для глаз
                  <button type="button" onClick={togglePrivacy} className="w-5 h-5 grid place-items-center rounded-full hover:bg-white/15 cursor-pointer" aria-label="Убрать">
                    <Icon name="x" className="w-3 h-3" />
                  </button>
                </span>
              )}
            </div>
          )}
          {(panel === 'visa' || panel === 'task') && (
            <VisaPicker
              initialKind={panel === 'task' ? 'task' : 'approve'}
              members={members}
              isGroup={isGroup}
              meId={meId}
              onPick={(v) => { setVisa(v); setPanel(null); areaRef.current?.focus() }}
              onClose={() => setPanel(null)}
            />
          )}
          {panel === 'schedule' && (
            <SchedulePicker
              onPick={(when) => submit(when)}
              peerAway={peerAway}
              onClose={() => setPanel(null)}
              onSilent={secret || slowLeft ? null : () => submit(undefined, { silent: true })}
            />
          )}
          {panel === 'emoji' && !secret && onSticker && (
            <div className="flex gap-1 px-2 pt-2" role="tablist" aria-label="Эмодзи, стикеры и GIF">
              {[['emoji', 'Эмодзи', 'smile'], ['stickers', 'Стикеры', 'sticker'], ['gif', 'GIF', 'image']].map(([id, label, icon]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mediaTab === id}
                  onClick={() => setMediaTab(id)}
                  className={`inline-flex items-center gap-1.5 h-9 px-2.5 rounded-full text-[13px] font-semibold cursor-pointer transition ${mediaTab === id ? 'bg-select text-select-fg' : 'text-muted hover:bg-hover'}`}
                >
                  <TabArt name={icon} /> {label}
                </button>
              ))}
            </div>
          )}
          {panel === 'emoji' && mediaTab !== 'emoji' && !secret && onSticker && (
            <div className="pt-1">
              <Suspense fallback={<div className="h-64 grid place-items-center"><span className="w-6 h-6 rounded-full border-2 border-line border-t-accent animate-spin" /></div>}>
              <MediaPanel
                tab={mediaTab === 'gif' ? 'gif' : 'stickers'}
                onError={onError}
                onSticker={(ref) => { pushRecentSticker(ref); onSticker(ref); setPanel(null) }}
                onGif={(file) => { onGif(file); setPanel(null) }}
              />
              </Suspense>
            </div>
          )}
          {panel === 'emoji' && (mediaTab === 'emoji' || secret || !onSticker) && (
            <div>
              <Suspense fallback={<div className="h-72 grid place-items-center"><span className="w-6 h-6 rounded-full border-2 border-line border-t-accent animate-spin" /></div>}>
                <EmojiPanel onPick={insertEmoji} />
              </Suspense>
            </div>
          )}
          {panel === 'format' && (
            <div role="group" aria-label="Форматирование">
              <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 border-t border-line mt-1">
                {[['**', 'Ж', 'font-bold'], ['_', 'К', 'italic'], ['~~', 'З', 'line-through'], ['||','Спойлер','text-xs'], ['`', '</>', 'font-mono text-[12px]']].map(([w, l, cls]) => (
                  <button key={w} type="button" onClick={() => insertFormat(w)} className={`h-8 min-w-9 px-2 rounded-lg hover:bg-hover cursor-pointer ${cls}`} title="Форматирование выделенного текста">
                    {l}
                  </button>
                ))}
                <select aria-label="Вставить блок кода" className="bg-raised rounded-lg p-1 text-xs" value="" onChange={e=>insertFormat('```' + e.target.value + '\n', '```')}>
                  <option value="" disabled>Блок кода…</option>
                  {['javascript','typescript','python','sql','json','html','css','bash','go','rust','java','cpp','text'].map(lang=><option key={lang}>{lang}</option>)}
                </select>
                <span className="ml-auto self-center text-[11px] text-faint pr-1">выделите текст и нажмите</span>
              </div>
            </div>
          )}

          {topicLabel && !recorder.recording && (
            <p className="px-3 pt-1.5 -mb-1 text-[11.5px] font-semibold text-muted truncate">В теме: {topicLabel}</p>
          )}
          {recorder.recording ? (
            <div className="flex items-center gap-3 px-3 py-2">
              <span className="w-2.5 h-2.5 rounded-full bg-accent animate-pulse" />
              <span className="font-semibold tabular-nums">{fmtSec(recorder.seconds)}</span>
              <div className="flex-1 flex items-center gap-[3px] h-8 overflow-hidden" aria-hidden="true">
                {Array.from({ length: 28 }).map((_, i) => (
                  <span key={i} className="w-[3px] rounded-full bg-accent/70" style={{ height: `${Math.max(12, Math.min(100, recorder.level * 260 * (0.5 + Math.abs(Math.sin(i * 1.7 + recorder.seconds)))))}%` }} />
                ))}
              </div>
              {hold ? (
                <>
                  <span className="text-[13px] font-semibold text-muted whitespace-nowrap select-none" style={{ transform: `translateX(${hold.dx}px)`, opacity: Math.max(0.25, 1 + hold.dx / 140) }}>
                    ‹ влево — отмена
                  </span>
                  <span
                    className="hidden min-[380px]:inline-flex items-center gap-0.5 h-7 px-2 rounded-full bg-hover text-muted text-[12px] font-semibold shrink-0 select-none"
                    style={{ transform: `translateY(${Math.max(-10, hold.dy / 6)}px)` }}
                    title="Проведите вверх — запись продолжится без пальца"
                  >
                    ↑ <Icon name="lock" className="w-3.5 h-3.5" />
                  </span>
                  <span className="w-10 h-10 rounded-full grid place-items-center bg-accent text-accent-fg shrink-0 select-none scale-110" aria-hidden="true">
                    <Icon name="mic" className="w-5 h-5" />
                  </span>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => recorder.stop(false)} className="text-[13px] font-semibold text-muted hover:text-danger cursor-pointer">Отмена</button>
                  <button type="button" onClick={() => recorder.stop(true)} className="w-10 h-10 rounded-full grid place-items-center bg-accent text-accent-fg cursor-pointer" aria-label="Отправить голосовое">
                    <Icon name="send" className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="flex items-end gap-0.5 px-1 py-1">
              {!editing && !secret && (
                <button ref={plusRef} type="button" className="cw-plus-button" aria-label="Действия и вложения" aria-expanded={panel==='menu'} aria-controls={panel==='menu'?'cw-composer-actions':undefined} onClick={()=>setPanel(panel==='menu'?null:'menu')}><span aria-hidden="true"/></button>
              )}
              <textarea
                ref={areaRef}
                rows={1}
                value={text}
                onChange={change}
                onKeyDown={onKeyDown}
                onSelect={e => {
                  if (e.target.selectionStart !== e.target.selectionEnd) setPanel('format')
                }}
                onPaste={onPaste}
                placeholder={secret ? 'Секретное сообщение' : visa?.kind === 'task' ? 'Что нужно сделать?' : visa ? 'Что нужно согласовать или прочитать?' : confidential ? 'Конфиденциальное сообщение…' : 'Сообщение'}
                className="flex-1 min-w-0 resize-none bg-transparent outline-none focus-visible:outline-none py-2.5 px-1 text-[15px] leading-[1.38] placeholder:text-faint max-h-[180px]"
                aria-label="Текст сообщения"
              />
              <button type="button" aria-label="Форматирование текста" aria-expanded={panel === 'format'} onMouseDown={e => e.preventDefault()} onClick={() => setPanel(panel === 'format' ? null : 'format')} className="rounded-lg px-2 h-10 text-sm font-semibold text-muted hover:bg-hover">Aa</button>
              <IconButton icon="smile" label={secret ? 'Эмодзи и форматирование' : 'Эмодзи, стикеры и GIF'} active={panel === 'emoji'} onClick={() => setPanel(panel === 'emoji' ? null : 'emoji')} />
              <input
                ref={fileRef}
                type="file"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) setAttachFile(f)
                  e.target.value = ''
                }}
              />
              {hasContent || editing || secret ? (
                <button
                  type="button"
                  onPointerDown={editing ? undefined : sendPressStart}
                  onPointerUp={() => { clearTimeout(pressTimer.current); pressTimer.current = null }}
                  onPointerCancel={cancelSendPress}
                  onPointerLeave={cancelSendPress}
                  onClick={sendClick}
                  onContextMenu={(e) => { e.preventDefault(); if (!editing) setPanel('schedule') }}
                  className={`cw-send-button w-10 h-10 rounded-full grid place-items-center bg-accent text-accent-fg shrink-0 transition cursor-pointer animate-swap ${slowLeft && !editing ? 'opacity-50' : ''}`}
                  aria-label={editing ? 'Сохранить' : 'Отправить (удерживайте, чтобы отложить)'}
                  title={editing ? 'Сохранить' : 'Отправить · правый клик — отправить позже'}
                >
                  <Icon name={editing ? 'check' : 'send'} className="w-5 h-5" strokeWidth={2.1} />
                </button>
              ) : (
                <>
                {!secret && (
                  <button
                    type="button"
                    onClick={() => !afterSend() && setSheet('round')}
                    className="w-10 h-10 rounded-full grid place-items-center text-muted hover:text-accent-ink hover:bg-accent-soft shrink-0 transition cursor-pointer"
                    aria-label="Записать видеосообщение"
                    title="Видеосообщение (кружок)"
                  >
                    <Icon name="round" className="w-[22px] h-[22px]" />
                  </button>
                )}
                <button
                  type="button"
                  onPointerDown={micDown}
                  onClick={(e) => e.detail === 0 && !afterSend() && recorder.start()}
                  onContextMenu={(e) => e.preventDefault()}
                  className="w-10 h-10 rounded-full grid place-items-center text-muted hover:text-accent-ink hover:bg-accent-soft shrink-0 transition cursor-pointer touch-none select-none animate-swap"
                  aria-label="Записать голосовое сообщение"
                  title="Голосовое: удерживайте и говорите · вверх — без рук · влево — отмена"
                >
                  <Icon name="mic" className="w-[22px] h-[22px]" />
                </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <RoundRecorder open={sheet === 'round'} onClose={() => setSheet(null)} onError={onError} onSend={(file) => onSend({ text: '', file, confidential: false, media: 'round' })} />
      {onLocation && <LocationPicker open={sheet === 'location'} onClose={() => setSheet(null)} onSend={onLocation} />}
      {onContact && <ContactPicker open={sheet === 'contact'} onClose={() => setSheet(null)} onPick={onContact} />}
    </div>
  )
}

export default Composer
