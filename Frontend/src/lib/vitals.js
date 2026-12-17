// Скорость интерфейса у сотрудников (библиотека web-vitals от Google).
// LCP — как быстро показался экран, INP — как быстро отвечают нажатия, CLS — «прыжки» вёрстки,
// плюс свои замеры: MENU — открытие меню сообщения, CHAT — открытие чата.
// Замеры копятся и уходят пачкой (не чаще раза в минуту и при сворачивании вкладки).
// Человек не передаётся — только тип устройства, раздел и сеть.
import { onCLS, onFCP, onINP, onLCP, onTTFB } from 'web-vitals/attribution'
import { api, tokenStore } from './api'

const queue = []
let started = false

const device = () => {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches
  if (!coarse) return 'desktop'
  return Math.min(window.screen.width, window.screen.height) < 600 ? 'phone' : 'tablet'
}

// /c/123 → /c, /tasks/5 → /tasks: раздел, а не конкретный чат.
const route = () => `/${location.pathname.split('/')[1] || ''}`.slice(0, 32)

const flush = () => {
  if (!queue.length || !tokenStore.get?.()) return
  const samples = queue.splice(0, 30)
  api.post('/api/metrics/vitals', { samples }, { keepalive: true }).catch(() => {})
}

export const reportMetric = (metric, value, target) => {
  if (!Number.isFinite(value) || value < 0) return
  queue.push({
    metric,
    value: metric === 'CLS' ? Math.round(value * 1000) / 1000 : Math.round(value),
    device: device(),
    route: route(),
    target: target ? String(target).slice(0, 120) : null,
    conn: navigator.connection?.effectiveType?.slice(0, 8) || null,
  })
  if (queue.length >= 25) flush()
}

export const startVitals = () => {
  if (started) return
  started = true
  const send = (m) => reportMetric(m.name, m.value, m.name === 'INP' ? m.attribution?.interactionTarget : m.name === 'LCP' ? m.attribution?.target : null)
  onLCP(send)
  onINP(send, { reportAllChanges: false })
  onCLS(send)
  onFCP(send)
  onTTFB(send)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
  window.addEventListener('pagehide', flush)
  setInterval(flush, 60_000)
}
