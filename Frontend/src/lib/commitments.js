// «Договорённости»: короткие подписи сроков и общий вызов действий.
import { api } from './api'

const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']

const hm = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`

// «сегодня 18:00», «завтра 10:00», «пт 18:00», «15 мар 18:00».
export function dueShort(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const days = Math.floor((d - start) / 864e5)
  if (days === 0) return `сегодня ${hm(d)}`
  if (days === 1) return `завтра ${hm(d)}`
  if (days === -1) return `вчера ${hm(d)}`
  if (days > 1 && days < 7) return `${WD[d.getDay()]} ${hm(d)}`
  return `${d.getDate()} ${MON[d.getMonth()]} ${hm(d)}`
}

// Действие над договорённостью; возвращает обновлённую плашку (или null, если её убрали).
export async function commitmentAction(id, action, body = {}) {
  const path = { done: 'done', reopen: 'reopen', dismiss: 'dismiss', due: 'due', task: 'task' }[action]
  const res = await api.post(`/api/commitments/${id}/${path}`, body)
  if (action === 'dismiss') return { brief: null, res }
  return { brief: res && { id: res.id, kind: res.kind, status: res.status, due_at: res.due_at, owner: res.owner && { id: res.owner.id, display_name: res.owner.display_name }, mine: res.mine, can_act: true }, res }
}
