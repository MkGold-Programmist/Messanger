import { useCallback, useInsertionEffect, useRef } from 'react'

// Постоянная ссылка на функцию, которая всегда видит свежие props/state.
// Нужна для обработчиков, передаваемых в memo-компоненты (пузыри сообщений):
// иначе каждая перерисовка чата перерисовывала бы всю ленту.
export const useStable = (fn) => {
  const ref = useRef(fn)
  useInsertionEffect(() => {
    ref.current = fn
  })
  return useCallback((...args) => ref.current(...args), [])
}
