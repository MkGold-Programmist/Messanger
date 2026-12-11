// Общие помощники рабочих разделов: задачи, CRM, календарь, рабочий день.
import { useSyncExternalStore } from 'react'
import { api } from './api'

export const TASK_STATUS = {
  new: { label: 'Ждёт выполнения', short: 'Новая', dot: '#8a7f81' },
  in_progress: { label: 'Выполняется', short: 'В работе', dot: '#2f7de1' },
  review: { label: 'Ждёт контроля', short: 'Контроль', dot: '#e0901b' },
  done: { label: 'Завершена', short: 'Готово', dot: '#1f9d55' },
  deferred: { label: 'Отложена', short: 'Отложена', dot: '#ab9fa1' },
}

// Этапы — последовательность, поэтому и цвет идёт по шкале: от светлого графита к тёмному,
// а финальный счёт — красная «пломба». Итоги: зелёный — успех, серый — провал.
export const DEAL_STAGES = [
  { id: 'new', label: 'Новая', color: '#b4b4bb' },
  { id: 'prep', label: 'Подготовка документов', color: '#8e8e95' },
  { id: 'invoice', label: 'Счёт выставлен', color: '#68686f' },
  { id: 'work', label: 'В работе', color: '#46464c' },
  { id: 'final', label: 'Финальный счёт', color: '#d71f2b' },
  { id: 'won', label: 'Сделка успешна', color: '#1f9d55' },
  { id: 'lost', label: 'Сделка провалена', color: '#9aa0ab' },
]
export const OPEN_STAGES = DEAL_STAGES.slice(0, 5)
export const stageOf = (id) => DEAL_STAGES.find((s) => s.id === id) || DEAL_STAGES[0]

export const EVENT_COLORS = {
  red: '#d71f2b',
  blue: '#2f7de1',
  green: '#1f9d55',
  orange: '#e0901b',
  violet: '#8b5cf6',
  gray: '#8a7f81',
}

export const ABSENCE_KINDS = {
  vacation: { label: 'Отпуск', color: '#1f9d55', emoji: '🏖' },
  sick: { label: 'Больничный', color: '#d71f2b', emoji: '🤒' },
  trip: { label: 'Командировка', color: '#2f7de1', emoji: '✈️' },
  dayoff: { label: 'Отгул', color: '#e0901b', emoji: '🌤' },
  remote: { label: 'Удалённо', color: '#8b5cf6', emoji: '🏠' },
}

const CUR = { RUB: '₽', USD: '$', EUR: '€', KZT: '₸', UZS: 'сум', TJS: 'смн', BYN: 'Br', CNY: '¥' }
export const CURRENCIES = Object.keys(CUR)

export const money = (value, currency = 'RUB', compact = false) => {
  const n = Number(value) || 0
  if (compact && n >= 1e6) return `${(n / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн ${CUR[currency] || currency}`
  if (compact && n >= 1e4) return `${(n / 1e3).toLocaleString('ru-RU', { maximumFractionDigits: 0 })} тыс ${CUR[currency] || currency}`
  return `${n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${CUR[currency] || currency}`
}

// 3725 → «1 ч 02 мин», для таймеров «1:02:05».
export const duration = (seconds, clock = false) => {
  const s = Math.max(0, Math.floor(seconds || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (clock) return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  if (!h) return `${m} мин`
  return `${h} ч ${String(m).padStart(2, '0')} мин`
}

const pad = (n) => String(n).padStart(2, '0')

// Значение для <input type="datetime-local"> в местном времени и обратно.
export const toLocalInput = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null)
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseYmd = (s) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const startOfWeek = (d) => {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}
export const addDays = (d, n) => {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}
export const sameYmd = (a, b) => ymd(new Date(a)) === ymd(new Date(b))

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']
const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
export const weekdayShort = (d) => WD[(new Date(d).getDay() + 6) % 7]
export const dayMonth = (d) => {
  const x = new Date(d)
  return `${x.getDate()} ${MONTHS[x.getMonth()]}`
}
export const monthTitle = (d) => {
  const x = new Date(d)
  return `${MONTHS_NOM[x.getMonth()]} ${x.getFullYear()}`
}
export const hm = (iso) => {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// «сегодня, 18:00», «завтра», «12 марта» — для сроков.
export const dueLabel = (iso) => {
  if (!iso) return 'без срока'
  const d = new Date(iso)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today) / 864e5)
  const t = hm(d)
  if (diff === 0) return `сегодня, ${t}`
  if (diff === 1) return `завтра, ${t}`
  if (diff === -1) return `вчера, ${t}`
  return `${dayMonth(d)}${d.getFullYear() !== today.getFullYear() ? ` ${d.getFullYear()}` : ''}, ${t}`
}

// Группы «Моего плана», как в Битрикс24 — по срокам.
export const planBucket = (task) => {
  if (task.status === 'done' || task.status === 'deferred') return 'closed'
  if (!task.deadline) return 'nodate'
  if (task.overdue) return 'overdue'
  const d = new Date(task.deadline)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.floor((d - today) / 864e5)
  if (days < 1) return 'today'
  if (days < 2) return 'tomorrow'
  if (days < 7) return 'week'
  return 'later'
}

export const timeAgo = (iso) => {
  const s = Math.round((Date.now() - new Date(iso)) / 1000)
  if (s < 60) return 'только что'
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`
  return `${dayMonth(iso)}, ${hm(iso)}`
}

// ---------- счётчики для меню (одни на всё приложение) ----------

let counters = { tasks: { overdue: 0, new: 0, review: 0, total: 0, active: 0 }, commitments: { overdue: 0, soon: 0 }, calendar: { invites: 0, next: null } }
const subs = new Set()
let timer = null
let inflight = null

export const refreshCounters = () => {
  if (inflight) return inflight
  inflight = api
    .get('/api/work/counters')
    .then((c) => {
      counters = c
      subs.forEach((fn) => fn())
    })
    .catch(() => {})
    .finally(() => {
      inflight = null
    })
  return inflight
}

const subscribe = (fn) => {
  subs.add(fn)
  if (subs.size === 1) {
    refreshCounters()
    timer = setInterval(() => document.visibilityState === 'visible' && refreshCounters(), 60_000)
    window.addEventListener('bastion:work', refreshCounters)
  }
  return () => {
    subs.delete(fn)
    if (!subs.size) {
      clearInterval(timer)
      window.removeEventListener('bastion:work', refreshCounters)
    }
  }
}

export const useWorkCounters = () => useSyncExternalStore(subscribe, () => counters)

// Сообщить меню, что задачи/встречи изменились.
export const workChanged = () => window.dispatchEvent(new Event('bastion:work'))
