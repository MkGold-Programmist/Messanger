// Какие стартовые окна сейчас открыты: утренняя сводка и «Пока вас не было» не должны
// появляться друг поверх друга — второе ждёт, пока закроют первое.
import { useSyncExternalStore } from 'react'

let digestOpen = false
const listeners = new Set()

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
