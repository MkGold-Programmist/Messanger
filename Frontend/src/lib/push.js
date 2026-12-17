import { tr } from './i18n.js'
// Регистрация service worker и подписка на Web Push.
import { api } from './api'

const urlBase64ToUint8Array = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

// iPhone/iPad: push работает только в приложении, добавленном на экран «Домой».
export const isIosBrowser = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches

let registrationPromise = null
export const registerServiceWorker = () => {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null)
  if (!registrationPromise) registrationPromise = navigator.serviceWorker.register('/sw.js').catch(() => null)
  return registrationPromise
}

export const currentSubscription = async () => {
  const reg = await registerServiceWorker()
  return reg ? reg.pushManager.getSubscription() : null
}

// Включить уведомления: разрешение браузера → подписка → сохранение на сервере.
export const enablePush = async () => {
  if (!pushSupported()) throw new Error(isIosBrowser() ? tr("На iPhone добавьте CompWork на экран «Домой» (Поделиться → На экран «Домой») и включите уведомления там.") : tr("Этот браузер не поддерживает уведомления"))
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error(tr("Уведомления запрещены. Разрешите их в настройках сайта (значок замка в адресной строке)."))
  const { enabled, public_key: key } = await api.get('/api/push/key')
  if (!enabled) throw new Error(tr("На сервере не настроены push-уведомления"))
  const reg = await registerServiceWorker()
  let sub = await reg.pushManager.getSubscription()
  // Ключ сервера сменился — старая подписка недействительна.
  if (sub && sub.options?.applicationServerKey) {
    const old = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    if (old !== key) {
      await sub.unsubscribe()
      sub = null
    }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) })
  await api.post('/api/push/subscribe', sub.toJSON())
  return sub
}

export const disablePush = async () => {
  const sub = await currentSubscription()
  if (!sub) return
  await api.post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
  await sub.unsubscribe()
}

// При каждом входе подтверждаем подписку на сервере (браузер мог её обновить).
export const refreshPushSubscription = async () => {
  if (!pushSupported() || Notification.permission !== 'granted') return
  try {
    const sub = await currentSubscription()
    if (sub) await api.post('/api/push/subscribe', sub.toJSON())
    else await enablePush()
  } catch {
    /* молча: пользователь увидит статус в настройках */
  }
}

// Короткий негромкий сигнал о новом сообщении (без аудиофайлов).
let audioCtx = null
export const playMessageSound = () => {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)()
    const t = audioCtx.currentTime
    ;[880, 1320].forEach((freq, i) => {
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t + i * 0.09)
      gain.gain.exponentialRampToValueAtTime(0.08, t + i * 0.09 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.16)
      osc.connect(gain).connect(audioCtx.destination)
      osc.start(t + i * 0.09)
      osc.stop(t + i * 0.09 + 0.18)
    })
  } catch {
    /* звук недоступен */
  }
}
