import { tr } from './i18n.js'
// Звонки: текущий активный звонок (исходящий или принятый) — общий для всего приложения.
import { api } from './api'

let current = null
const subs = new Set()
export const getActiveCall = () => current
export const setActiveCall = (call) => {
  current = call
  subs.forEach((f) => f())
}
export const subscribeActiveCall = (f) => {
  subs.add(f)
  return () => subs.delete(f)
}

export const startCall = async (chatId, video) => {
  if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) throw new Error(tr("Этот браузер не поддерживает звонки"))
  if (current) throw new Error(tr("Вы уже в звонке"))
  const call = await api.post('/api/calls', { chat_id: chatId, video })
  setActiveCall(call)
  return call
}

// Простые сигналы на WebAudio: гудки у звонящего и мелодия входящего — без файлов.
export const playTone = (kind) => {
  let ctx
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)()
  } catch {
    return () => {}
  }
  const beep = (freq, start, dur, gain = 0.06) => {
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.type = 'sine'
    o.frequency.value = freq
    g.gain.setValueAtTime(0, ctx.currentTime + start)
    g.gain.linearRampToValueAtTime(gain, ctx.currentTime + start + 0.02)
    g.gain.setValueAtTime(gain, ctx.currentTime + start + dur - 0.03)
    g.gain.linearRampToValueAtTime(0, ctx.currentTime + start + dur)
    o.connect(g).connect(ctx.destination)
    o.start(ctx.currentTime + start)
    o.stop(ctx.currentTime + start + dur + 0.05)
  }
  const cycle = () => {
    if (kind === 'ring') {
      ;[0, 0.18, 0.36].forEach((t, i) => beep([660, 880, 990][i], t, 0.16, 0.08))
      ;[1.0, 1.18, 1.36].forEach((t, i) => beep([660, 880, 990][i], t, 0.16, 0.08))
    } else beep(425, 0, 1.0, 0.04)
  }
  cycle()
  const id = setInterval(cycle, kind === 'ring' ? 3000 : 4000)
  return () => {
    clearInterval(id)
    ctx.close().catch(() => {})
  }
}

export const callDuration = (fromIso, nowMs) => {
  if (!fromIso) return ''
  const s = Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}
