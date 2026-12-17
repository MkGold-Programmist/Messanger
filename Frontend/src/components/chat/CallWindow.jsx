import { tr } from '../../lib/i18n.js'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { callDuration, getActiveCall, playTone, setActiveCall, subscribeActiveCall } from '../../lib/calls'
import { useApp } from '../../context/AppContext'
import { useChats } from '../../context/ChatsContext'
import { Avatar } from '../ui/kit'
import Icon from '../ui/Icon'

const FINAL = ['ended', 'missed', 'declined']
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
const VIDEO = { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const RoundButton = ({ icon, label, onClick, active = true, danger = false, disabled = false }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    title={label}
    aria-pressed={!danger ? !active : undefined}
    className={`w-14 h-14 rounded-full grid place-items-center transition cursor-pointer disabled:opacity-40 disabled:cursor-default ${
      danger ? 'bg-[#e5484d] text-white hover:brightness-110' : active ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-white text-[#111] hover:bg-white/90'
    }`}
  >
    <Icon name={icon} className="w-6 h-6" />
  </button>
)

// Окно звонка 1:1. WebRTC с «вежливым» согласованием (perfect negotiation):
// принимающий уступает при встречных предложениях — так безопасно включать камеру
// или демонстрацию экрана посреди разговора.
const CallWindow = ({ call, onEnd }) => {
  const { toast } = useApp()
  const navigate = useNavigate()
  const [status, setStatus] = useState(call.status)
  const [answeredAt, setAnsweredAt] = useState(call.answered_at)
  const [conn, setConn] = useState('new')
  const [micOn, setMicOn] = useState(true)
  const [camOn, setCamOn] = useState(call.video)
  const [sharing, setSharing] = useState(false)
  const [remoteVideo, setRemoteVideo] = useState(false)
  const [peer, setPeer] = useState({ muted: false, video: call.video })
  const [minimized, setMinimized] = useState(false)
  const [hasCam, setHasCam] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const rt = useRef(null)
  const localEl = useRef(null)
  const remoteEl = useRef(null)
  const audioEl = useRef(null)
  const endRef = useRef(onEnd)
  const toastRef = useRef(toast)
  useEffect(() => {
    endRef.current = onEnd
    toastRef.current = toast
  })

  const attach = () => {
    const r = rt.current
    if (!r) return
    const localStream = r.screenTrack ? new MediaStream([r.screenTrack]) : r.camTrack ? new MediaStream([r.camTrack]) : null
    if (localEl.current && localEl.current.srcObject?.getTracks()[0] !== localStream?.getTracks()[0]) localEl.current.srcObject = localStream
    if (remoteEl.current && remoteEl.current.srcObject !== r.remote) remoteEl.current.srcObject = r.remote
    if (audioEl.current && audioEl.current.srcObject !== r.remote) {
      audioEl.current.srcObject = r.remote
      audioEl.current.play?.().catch(() => {})
    }
  }
  // Элементы <video> пересоздаются при сворачивании — каждый раз подключаем потоки заново.
  useEffect(attach)

  useEffect(() => {
    let alive = true
    const ctrl = new AbortController()
    const polite = call.incoming
    const pc = new RTCPeerConnection({ iceServers: call.ice_servers })
    const remote = new MediaStream()
    const r = { pc, remote, local: null, camTrack: null, screenTrack: null, makingOffer: false, pendingIce: [], iceOut: [], iceTimer: null }
    rt.current = r

    const signal = (kind, payload) => api.post(`/api/calls/${call.id}/signal`, { kind, payload: JSON.stringify(payload) }).catch(() => {})
    r.signal = signal
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate) return
      r.iceOut.push(candidate.toJSON())
      if (!r.iceTimer)
        r.iceTimer = setTimeout(() => {
          r.iceTimer = null
          const batch = r.iceOut.splice(0)
          if (batch.length) signal('ice', batch)
        }, 150)
    }
    pc.ontrack = ({ track }) => {
      remote.addTrack(track)
      const upd = () => setRemoteVideo(remote.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted))
      track.onunmute = upd
      track.onmute = upd
      track.onended = upd
      upd()
      attach()
    }
    let lostAt = 0
    pc.onconnectionstatechange = () => {
      setConn(pc.connectionState)
      if (pc.connectionState === 'failed') pc.restartIce?.()
      lostAt = ['failed', 'disconnected'].includes(pc.connectionState) ? lostAt || Date.now() : 0
    }
    pc.onnegotiationneeded = async () => {
      // Принимающий ждёт предложения звонящего — оно уже лежит на сервере.
      if (polite && !pc.remoteDescription) return
      try {
        r.makingOffer = true
        await pc.setLocalDescription()
        signal(pc.localDescription.type, pc.localDescription)
      } catch {
        /* повторим при следующем событии */
      } finally {
        r.makingOffer = false
      }
    }
    const onDescription = async (desc) => {
      const collision = desc.type === 'offer' && (r.makingOffer || pc.signalingState !== 'stable')
      if (!polite && collision) return
      await pc.setRemoteDescription(desc)
      for (const c of r.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {})
      if (desc.type === 'offer') {
        await pc.setLocalDescription()
        signal(pc.localDescription.type, pc.localDescription)
      }
    }
    const onIce = async (list) => {
      for (const c of list) {
        if (!pc.remoteDescription) r.pendingIce.push(c)
        else await pc.addIceCandidate(c).catch(() => {})
      }
    }
    const finish = (final) => {
      if (!alive) return
      if (!call.incoming && final === 'declined') toastRef.current('Собеседник отклонил звонок')
      if (!call.incoming && final === 'missed') toastRef.current('Собеседник не ответил')
      endRef.current()
    }

    ;(async () => {
      try {
        const local = await navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: call.video ? VIDEO : false })
        if (!alive) return local.getTracks().forEach((t) => t.stop())
        r.local = local
        r.camTrack = local.getVideoTracks()[0] || null
        setHasCam(!!r.camTrack)
        local.getTracks().forEach((t) => pc.addTrack(t, local))
        attach()
      } catch {
        if (!alive) return
        toastRef.current(call.video ? 'Нет доступа к камере или микрофону — вас не будет слышно' : 'Нет доступа к микрофону — вас не будет слышно', 'error')
        pc.addTransceiver('audio', { direction: 'recvonly' })
        if (call.video) pc.addTransceiver('video', { direction: 'recvonly' })
        setMicOn(false)
        setCamOn(false)
      }
      let after = 0
      let known = call.status
      while (alive) {
        try {
          const res = await api.get(`/api/calls/${call.id}/poll`, { after, known, wait: 20 }, { signal: ctrl.signal })
          if (!alive) break
          known = res.call.status
          setStatus(known)
          setAnsweredAt(res.call.answered_at)
          for (const s of res.signals) {
            after = Math.max(after, s.id)
            let p
            try {
              p = JSON.parse(s.payload)
            } catch {
              continue
            }
            if (s.kind === 'ice') await onIce(Array.isArray(p) ? p : [p])
            else if (s.kind === 'media') setPeer({ muted: !!p.muted, video: !!p.video })
            else await onDescription(p).catch(() => {})
          }
          if (FINAL.includes(known)) {
            finish(known)
            break
          }
          // Связь пропала надолго (собеседник закрыл вкладку) — завершаем сами.
          if (lostAt && Date.now() - lostAt > 25000) {
            api.post(`/api/calls/${call.id}/hangup`).catch(() => {})
            toastRef.current('Связь с собеседником потеряна', 'error')
            finish('ended')
            break
          }
        } catch (e) {
          if (e.name === 'AbortError' || !alive) break
          if (e.status === 404) {
            finish('ended')
            break
          }
          await wait(1500)
        }
      }
    })()

    return () => {
      alive = false
      ctrl.abort()
      clearTimeout(r.iceTimer)
      r.local?.getTracks().forEach((t) => t.stop())
      r.camTrack?.stop()
      r.screenTrack?.stop()
      pc.close()
    }
    // Звонок живёт, пока не сменился его id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.id])

  // Гудки, пока собеседник не ответил.
  const ringing = status === 'ringing' && !call.incoming
  useEffect(() => (ringing ? playTone('ringback') : undefined), [ringing])

  useEffect(() => {
    if (status !== 'active') return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [status])

  const sendMedia = (next) => rt.current?.signal('media', next)

  const setOutgoingVideo = async (track) => {
    const { pc } = rt.current
    const tr =
      pc.getTransceivers().find((t) => t.sender.track?.kind === 'video') ||
      pc.getTransceivers().find((t) => t.receiver.track?.kind === 'video' && t.currentDirection !== 'stopped')
    if (tr) {
      await tr.sender.replaceTrack(track)
      if (track && !tr.direction.includes('send')) tr.direction = 'sendrecv'
    } else if (track) {
      pc.addTrack(track, rt.current.local || new MediaStream([track]))
    }
  }

  const toggleMic = () => {
    const tracks = rt.current?.local?.getAudioTracks() || []
    if (!tracks.length) return toast(tr("Микрофон недоступен"), 'error')
    const next = !micOn
    tracks.forEach((t) => (t.enabled = next))
    setMicOn(next)
    sendMedia({ muted: !next, video: camOn || sharing })
  }

  const toggleCam = async () => {
    const r = rt.current
    const next = !camOn
    try {
      if (next && !r.camTrack) {
        const s = await navigator.mediaDevices.getUserMedia({ video: VIDEO })
        r.camTrack = s.getVideoTracks()[0]
        setHasCam(true)
        if (!r.screenTrack) await setOutgoingVideo(r.camTrack)
      } else if (r.camTrack) {
        r.camTrack.enabled = next
      }
      setCamOn(next)
      sendMedia({ muted: !micOn, video: next || sharing })
      attach()
    } catch {
      toast(tr("Нет доступа к камере"), 'error')
    }
  }

  const stopShare = async () => {
    const r = rt.current
    if (!r?.screenTrack) return
    r.screenTrack.stop()
    r.screenTrack = null
    await setOutgoingVideo(r.camTrack || null)
    setSharing(false)
    sendMedia({ muted: !micOn, video: camOn })
    attach()
  }

  const toggleShare = async () => {
    if (sharing) return stopShare()
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false })
      const track = s.getVideoTracks()[0]
      track.contentHint = 'detail'
      track.onended = () => stopShare()
      rt.current.screenTrack = track
      await setOutgoingVideo(track)
      setSharing(true)
      sendMedia({ muted: !micOn, video: true })
      attach()
    } catch (e) {
      if (e?.name !== 'NotAllowedError') toast(tr("Не удалось начать демонстрацию экрана"), 'error')
    }
  }

  const hangup = () => {
    api.post(`/api/calls/${call.id}/hangup`).catch(() => {})
    onEnd()
  }

  const canShare = !!navigator.mediaDevices?.getDisplayMedia
  const statusText =
    status === 'ringing'
      ? call.incoming
        ? 'Соединяем…'
        : 'Вызываем…'
      : conn === 'connected'
        ? callDuration(answeredAt, now)
        : ['failed', 'disconnected'].includes(conn)
          ? 'Связь прервалась — переподключаемся…'
          : 'Соединяем…'
  const showRemoteVideo = remoteVideo && peer.video
  const showLocal = (camOn && hasCam) || sharing

  if (minimized) {
    return (
      <div className="fixed z-[90] top-2 left-1/2 -translate-x-1/2 safe-top">
        <audio ref={audioEl} autoPlay />
        <div className="flex items-center gap-2 h-12 pl-2 pr-1.5 rounded-full bg-[#1b1d22] text-white shadow-[var(--shadow)] animate-pop">
          <button type="button" onClick={() => setMinimized(false)} className="flex items-center gap-2 cursor-pointer pr-1" aria-label={tr("Развернуть звонок")}>
            <Avatar src={call.peer.avatar} name={call.peer.display_name} id={call.peer.id} size={34} />
            <span className="text-left leading-tight">
              <span className="block text-[13px] font-bold max-w-[140px] truncate">{call.peer.display_name}</span>
              <span className="block text-[11.5px] text-white/70 tabular-nums">{statusText}</span>
            </span>
          </button>
          <button type="button" onClick={toggleMic} className={`w-9 h-9 rounded-full grid place-items-center cursor-pointer ${micOn ? 'bg-white/15' : 'bg-white text-[#111]'}`} aria-label={micOn ? tr("Выключить микрофон") : tr("Включить микрофон")}>
            <Icon name={micOn ? 'mic' : 'micOff'} className="w-[18px] h-[18px]" />
          </button>
          <button type="button" onClick={hangup} className="w-9 h-9 rounded-full grid place-items-center bg-[#e5484d] cursor-pointer" aria-label={tr("Завершить звонок")}>
            <Icon name="hangup" className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-[90] bg-[#0f1115] text-white flex flex-col animate-fade" role="dialog" aria-label={tr("Звонок: {value0}", { value0: call.peer.display_name })}>
      <audio ref={audioEl} autoPlay />
      <div className="absolute inset-0 overflow-hidden">
        <video ref={remoteEl} autoPlay playsInline muted className={`w-full h-full object-contain bg-black transition-opacity ${showRemoteVideo ? 'opacity-100' : 'opacity-0'}`} />
        {!showRemoteVideo && (
          <div className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_50%_35%,#2a2f3a,#0f1115_70%)]">
            <div className="flex flex-col items-center gap-4">
              <span className={`rounded-full p-1.5 ${status === 'ringing' ? 'animate-pulse ring-4 ring-white/15' : ''}`}>
                <Avatar src={call.peer.avatar} name={call.peer.display_name} id={call.peer.id} size={128} />
              </span>
            </div>
          </div>
        )}
      </div>

      <header className="relative flex items-start justify-between gap-3 p-4 safe-top bg-gradient-to-b from-black/60 to-transparent">
        <div className="min-w-0">
          <p className="text-[19px] font-bold truncate">{call.peer.display_name}</p>
          <p className="text-[14px] text-white/75 tabular-nums flex items-center gap-1.5">
            {statusText}
            {peer.muted && status === 'active' && <span className="inline-flex items-center gap-1 text-white/60">· <Icon name="micOff" className="w-3.5 h-3.5" /> {tr("микрофон выключен")}</span>}
          </p>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => { setMinimized(true); navigate(`/c/${call.chat_id}`) }} className="w-10 h-10 rounded-full grid place-items-center bg-white/10 hover:bg-white/20 cursor-pointer" aria-label={tr("Свернуть звонок в чат")} title={tr("Свернуть — вернуться в чат")}>
            <Icon name="minimize" className="w-5 h-5" />
          </button>
        </div>
      </header>

      {showLocal && (
        <video
          ref={localEl}
          autoPlay
          playsInline
          muted
          className={`absolute right-4 bottom-32 w-32 sm:w-48 aspect-[3/4] sm:aspect-video object-cover rounded-2xl border border-white/20 shadow-xl bg-black ${sharing ? '' : '-scale-x-100'}`}
        />
      )}
      {sharing && (
        <p className="absolute left-1/2 -translate-x-1/2 bottom-32 px-3 py-1.5 rounded-full bg-[#e5484d] text-[13px] font-semibold inline-flex items-center gap-1.5">
          <Icon name="screen" className="w-4 h-4" /> {tr("Вы показываете экран")}
        </p>
      )}

      <div className="relative mt-auto flex items-center justify-center gap-3 sm:gap-4 p-6 pb-8 safe-bottom bg-gradient-to-t from-black/70 to-transparent">
        <RoundButton icon={micOn ? 'mic' : 'micOff'} label={micOn ? tr("Выключить микрофон") : tr("Включить микрофон")} active={micOn} onClick={toggleMic} />
        <RoundButton icon={camOn ? 'video' : 'videoOff'} label={camOn ? tr("Выключить камеру") : tr("Включить камеру")} active={camOn} onClick={toggleCam} />
        {canShare && <RoundButton icon="screen" label={sharing ? tr("Остановить демонстрацию") : tr("Показать экран")} active={!sharing} onClick={toggleShare} />}
        <RoundButton icon="hangup" label={tr("Завершить звонок")} danger onClick={hangup} />
      </div>
    </div>
  )
}

// Входящий звонок поверх любого экрана.
const IncomingCall = ({ call, onAccept, onDecline }) => {
  useEffect(() => {
    const stop = playTone('ring')
    navigator.vibrate?.([400, 200, 400])
    return stop
  }, [])
  return (
    <div className="fixed z-[91] inset-x-0 top-0 flex justify-center p-3 safe-top pointer-events-none">
      <div className="pointer-events-auto w-full max-w-sm rounded-3xl bg-[#1b1d22] text-white shadow-2xl p-4 animate-pop" role="alertdialog" aria-label={tr("Входящий звонок: {value0}", { value0: call.peer.display_name })}>
        <div className="flex items-center gap-3">
          <span className="rounded-full ring-4 ring-white/10 animate-pulse">
            <Avatar src={call.peer.avatar} name={call.peer.display_name} id={call.peer.id} size={52} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[16px] truncate">{call.peer.display_name}</p>
            <p className="text-[13px] text-white/70 flex items-center gap-1">
              <Icon name={call.video ? 'video' : 'phone'} className="w-3.5 h-3.5" />
              {call.video ? tr("Входящий видеозвонок") : tr("Входящий звонок")}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-4">
          <button type="button" onClick={onDecline} className="h-11 rounded-2xl bg-[#e5484d] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer hover:brightness-110">
            <Icon name="hangup" className="w-5 h-5" /> {tr("Отклонить")}
          </button>
          <button type="button" onClick={onAccept} className="h-11 rounded-2xl bg-[#1f9d55] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer hover:brightness-110">
            <Icon name={call.video ? 'video' : 'phone'} className="w-5 h-5" /> {tr("Ответить")}
          </button>
        </div>
      </div>
    </div>
  )
}

const CallLayer = () => {
  const active = useSyncExternalStore(subscribeActiveCall, getActiveCall)
  const { incomingCall } = useChats()
  const { toast } = useApp()
  const [dismissed, setDismissed] = useState(null)
  const incoming = incomingCall && !active && incomingCall.id !== dismissed ? incomingCall : null

  const accept = async () => {
    setDismissed(incoming.id)
    if (!window.RTCPeerConnection) return toast(tr("Этот браузер не поддерживает звонки"), 'error')
    try {
      setActiveCall(await api.post(`/api/calls/${incoming.id}/answer`))
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const decline = () => {
    setDismissed(incoming.id)
    api.post(`/api/calls/${incoming.id}/decline`).catch(() => {})
  }

  return (
    <>
      {incoming && <IncomingCall key={incoming.id} call={incoming} onAccept={accept} onDecline={decline} />}
      {active && <CallWindow key={active.id} call={active} onEnd={() => setActiveCall(null)} />}
    </>
  )
}

export default CallLayer
