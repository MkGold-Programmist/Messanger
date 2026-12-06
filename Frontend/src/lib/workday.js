// Рабочий день: одно общее состояние на всё приложение (кнопка в панели, страница «Время»,
// окно отметки) — один запрос и один таймер вместо отдельных у каждого компонента.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { api } from './api'
import { useApp } from '../context/AppContext'

const STATE = {
  off: { label: 'День не начат', color: '#ab9fa1' },
  working: { label: 'Работаю', color: '#1f9d55' },
  paused: { label: 'Перерыв', color: '#e0901b' },
  done: { label: 'День завершён', color: '#8a7f81' },
}
export const dayState = (s) => STATE[s] || STATE.off

// Где начат день: подпись, значок и цвет.
export const PRESENCE = {
  office: { label: 'В офисе', icon: 'building', color: '#1f9d55' },
  remote: { label: 'Удалённо', icon: 'home', color: '#8b5cf6' },
  outside: { label: 'Вне офиса', icon: 'alert', color: '#e0901b' },
}
export const METHOD = { wifi: 'Wi-Fi офиса', geo: 'геопозиция', qr: 'QR на входе', remote: 'по графику', none: 'не подтверждено' }
export const REVIEW = {
  pending: { label: 'На проверке', color: '#e0901b' },
  approved: { label: 'Одобрено', color: '#1f9d55' },
  rejected: { label: 'Не засчитано', color: '#ec2533' },
}

let snap = { day: null, at: 0, sheet: null }
const subs = new Set()
const emit = (patch) => {
  snap = { ...snap, ...patch }
  subs.forEach((f) => f())
}
const subscribe = (f) => {
  subs.add(f)
  if (subs.size === 1 && !snap.day) load()
  return () => subs.delete(f)
}
const setDay = (d) => d && emit({ day: { ...(snap.day || {}), ...d }, at: Date.now() })

let inflight = null
export const load = () => {
  inflight ||= api
    .get('/api/timeman/today', undefined, { direct: true })
    .then(setDay)
    .catch(() => {})
    .finally(() => {
      inflight = null
    })
  return inflight
}

// Перерисовка раз в секунду — только у тех, кто показывает живой счётчик, и только пока день идёт.
const useTicker = (on) => {
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (!on) return
    const t = () => setNow(Date.now())
    const raf = requestAnimationFrame(t)
    const id = setInterval(t, 1000)
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(id)
    }
  }, [on])
  return now
}

export const useWorkDay = ({ live: wantLive = true } = {}) => {
  const s = useSyncExternalStore(subscribe, () => snap)
  const day = s.day
  const now = useTicker(wantLive && day?.status === 'working')
  const live = day ? day.worked_seconds + (day.status === 'working' && now > s.at ? Math.floor((now - s.at) / 1000) : 0) : 0
  return { day, live, sheet: s.sheet, reload: load }
}

// ---------- геопозиция ----------

const geoPermission = async () => {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state
  } catch {
    return 'prompt'
  }
}

export const getPosition = ({ timeout = 12000 } = {}) =>
  new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ error: 'Браузер не умеет определять геопозицию' })
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) =>
        resolve({
          error: e.code === 1 ? 'Доступ к геопозиции запрещён — разрешите его в настройках браузера' : e.code === 3 ? 'Геопозиция не определилась вовремя' : 'Не удалось определить геопозицию',
        }),
      { enableHighAccuracy: true, timeout, maximumAge: 30_000 },
    )
  })

// Сигналы для проверки: геопозицию спрашиваем, только если без неё не обойтись.
const signals = async ({ qr, quiet = false } = {}) => {
  const c = snap.day?.check
  if (qr) return { qr }
  if (!c?.active || c.network || !c.geo) return {}
  if (quiet && (await geoPermission()) !== 'granted') return {}
  const pos = await getPosition({ timeout: quiet ? 6000 : 12000 })
  return pos.error ? { geoError: pos.error } : pos
}

const post = async (action, body) => {
  const d = await api.post(`/api/timeman/${action}`, body, { direct: true })
  setDay(d)
  window.dispatchEvent(new CustomEvent('bastion:timeman', { detail: d }))
  return d
}

export const openSheet = (sheet) => emit({ sheet })
export const closeSheet = () => emit({ sheet: null })

/**
 * Начать день (или подтвердить присутствие уже начатого — mode: 'verify').
 * Счастливый путь — одно нажатие: сервер сам узнаёт офисный Wi-Fi, геопозиция
 * спрашивается, только если сети нет. Если подтвердить офис не удалось, открывается
 * окно отметки с объяснением и вариантами (повторить, QR на входе, работа вне офиса).
 */
export const startDay = async ({ qr, reason, confirmOutside, mode = 'start' } = {}) => {
  const sig = await signals({ qr })
  const { geoError, ...body } = sig
  try {
    const d = await post(mode, { ...body, reason: reason || null, confirm_outside: !!confirmOutside })
    closeSheet()
    if (mode === 'verify' && d.check?.presence !== 'office') {
      openSheet({ mode, check: d.check, geoError })
      return null
    }
    return d
  } catch (e) {
    if (e.status === 428 && e.data?.check) {
      openSheet({ mode, check: e.data.check, geoError })
      return null
    }
    throw e
  }
}

export const pauseDay = () => post('pause')
export const resumeDay = () => post('resume')
export const finishDay = async (report) => {
  const c = snap.day?.check
  const body = c?.active && c.verify_finish ? await signals({ quiet: true }) : {}
  delete body.geoError
  return post('finish', { ...body, report })
}

// Другие вкладки и окна (например, отметка с телефона) — подтягиваем свежее состояние.
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => subs.size && load())
}

// ---------- действия с понятными уведомлениями ----------

const placeText = (d) => {
  if (!d?.presence) return ''
  const p = PRESENCE[d.presence]
  if (d.presence === 'office') return ` · ${p.label}${d.office ? ` «${d.office}»` : ''} (${METHOD[d.presence_method] || ''})`
  if (d.presence === 'remote') return ` · ${p.label}`
  return d.review === 'pending' ? ' · вне офиса, отправлено руководителю' : ' · вне офиса'
}

export const useDayActions = () => {
  const { toast } = useApp()
  const [busy, setBusy] = useState(null)
  const run = useCallback(
    async (name, fn, ok) => {
      setBusy(name)
      try {
        const d = await fn()
        if (d && ok) toast(ok(d))
        return d
      } catch (e) {
        toast(e.message, 'error')
      } finally {
        setBusy(null)
      }
    },
    [toast],
  )
  return {
    busy,
    start: (opts = {}) => run('start', () => startDay(opts), (d) => `${d.worked_seconds > 60 ? 'День продолжен' : 'Рабочий день начат'}${placeText(d)}`),
    verify: (opts = {}) => run('verify', () => startDay({ ...opts, mode: 'verify' }), (d) => `Присутствие подтверждено${placeText(d)}`),
    pause: () => run('pause', pauseDay),
    resume: () => run('resume', resumeDay),
    finish: (report) => run('finish', () => finishDay(report), () => 'Рабочий день завершён. Хорошего вечера!'),
  }
}


export const qrFromText = (text) => {
  try {
    const u = new URL(text)
    return u.searchParams.get('qr')
  } catch {
    return /^\d+\.[A-Z2-7]{8,}$/i.test(text) ? text : null
  }
}

// ---------- CSV для Excel (точка с запятой и BOM — так его открывает русский Excel) ----------

export const downloadCsv = (name, rows) => {
  const esc = (v) => {
    const s = v == null ? '' : String(v)
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const text = '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
