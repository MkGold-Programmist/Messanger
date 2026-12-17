// Какие стартовые окна сейчас открыты: утренняя сводка и «Пока вас не было» не должны
// появляться друг поверх друга — второе ждёт, пока закроют первое.
import { useSyncExternalStore } from 'react'

let digestOpen = false
// Пока не известно, покажется ли сводка, «Пока вас не было» ждёт: иначе при быстром
// старте оба окна открывались одновременно, одно поверх другого.
let digestChecked = false
const listeners = new Set()

export const setDigestChecked = () => {
  if (digestChecked) return
  digestChecked = true
  listeners.forEach((l) => l())
}
setTimeout(setDigestChecked, 5000) // сводка не ответила — не держим второе окно вечно

export const setDigestOpen = (v) => {
  if (digestOpen === v) return
  digestOpen = v
  listeners.forEach((l) => l())
}

const subscribe = (l) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useDigestOpen = () => useSyncExternalStore(subscribe, () => digestOpen, () => false)

export const useDigestChecked = () => useSyncExternalStore(subscribe, () => digestChecked, () => true)
