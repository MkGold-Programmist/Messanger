import { lazy, Suspense, useEffect, useSyncExternalStore } from 'react'
import { useChats } from '../../context/ChatsContext'
import { getActiveCall, subscribeActiveCall } from '../../lib/calls'

// Окно звонка (WebRTC) грузится только когда звонок действительно есть —
// стартовый бандл не тащит его каждому, кто просто открыл чаты.
const load = () => import('./CallWindow')
const CallLayer = lazy(load)

export default function CallHost() {
  const active = useSyncExternalStore(subscribeActiveCall, getActiveCall)
  const { incomingCall } = useChats()
  // Подгружаем заранее в простое: входящий звонок покажется мгновенно.
  useEffect(() => {
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 2500))
    const cancel = window.cancelIdleCallback || clearTimeout
    const id = idle(() => load().catch(() => {}), { timeout: 6000 })
    return () => cancel(id)
  }, [])
  if (!active && !incomingCall) return null
  return (
    <Suspense fallback={null}>
      <CallLayer />
    </Suspense>
  )
}
