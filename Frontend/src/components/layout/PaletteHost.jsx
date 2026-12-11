import { lazy, Suspense, useEffect, useState } from 'react'

// Палитра ⌘K грузится при первом вызове: до этого — только слушатель клавиш,
// без лишнего кода в стартовом бандле и без перерисовок на каждое новое сообщение.
let Ready = null // уже загруженный модуль рисуем сразу, без пропуска кадра у lazy
const load = () => import('./CommandPalette').then((m) => (Ready = m.default) && m)
const CommandPalette = lazy(load)

export default function PaletteHost({ onAction }) {
  const [wanted, setWanted] = useState(false)
  // Догружаем в простое после старта — к первому ⌘K код уже готов и ни одна буква не теряется.
  useEffect(() => {
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500))
    const cancel = window.cancelIdleCallback || clearTimeout
    const id = idle(() => load().catch(() => {}), { timeout: 4000 })
    return () => cancel(id)
  }, [])
  useEffect(() => {
    if (wanted) return
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setWanted(true)
      }
    }
    const onOpen = () => setWanted(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('bastion:palette', onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('bastion:palette', onOpen)
    }
  }, [wanted])
  if (!wanted) return null
  if (Ready) return <Ready onAction={onAction} initialOpen />
  return (
    <Suspense fallback={null}>
      <CommandPalette onAction={onAction} initialOpen />
    </Suspense>
  )
}
