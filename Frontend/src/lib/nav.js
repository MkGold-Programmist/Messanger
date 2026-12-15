import { studioSnapshot } from './studio'
// Быстрая и плавная навигация между разделами.
//
// 1. Переходы между разделами анимируются View Transitions. Если нажать второй раздел,
//    пока идёт анимация первого, браузер обрывает её на середине и снимает «старый»
//    кадр с недорисованной страницы — интерфейс дёргается. Поэтому активный переход мы
//    отслеживаем: при повторном нажатии он мгновенно завершается, а новый раздел
//    открывается сразу, без второй анимации поверх первой.
// 2. Код разделов (Задачи, CRM, Календарь…) загружается отдельно. Чтобы при переходе не
//    мигал индикатор загрузки, код подгружается заранее: при наведении на пункт меню
//    и в свободное время после старта приложения.
import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

let active = null

export const trackViewTransitions = () => {
  if (typeof document === 'undefined' || !document.startViewTransition || document.startViewTransition.__tracked) return
  const original = document.startViewTransition.bind(document)
  const tracked = (arg) => {
    const t = original(arg)
    active = t
    const clear = () => {
      if (active === t) active = null
    }
    t.finished.then(clear, clear)
    // Прерванный переход отклоняет ready — это штатно, не ошибка.
    t.ready.catch(() => {})
    return t
  }
  tracked.__tracked = true
  document.startViewTransition = tracked

  // Пока идёт анимация, браузер отдаёт все нажатия корню документа — клик по другому
  // разделу просто терялся. Ловим такой клик, мгновенно доводим анимацию и повторяем
  // нажатие по настоящему элементу под пальцем/курсором.
  const root = document.documentElement
  let skipping = null
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (active && e.target === root) skipping = finishTransition()
    },
    true,
  )
  document.addEventListener(
    'click',
    (e) => {
      if (e.target !== root || !(active || skipping)) return
      const wait = skipping || finishTransition()
      skipping = null
      e.stopPropagation()
      const { clientX: x, clientY: y } = e
      wait.then(() =>
        requestAnimationFrame(() => {
          const el = document.elementFromPoint(x, y)
          const target = el?.closest('a[href], button, [role="tab"], [role="button"], [role="menuitem"], label')
          if (target && !target.disabled) target.click()
        }),
      )
    },
    true,
  )
}

export const transitionRunning = () => !!active

// Мгновенно доводит текущую анимацию до конца. Промис — когда роутер дорисовал её
// страницу: только после этого можно переходить дальше, иначе отложенное обновление
// прерванного перехода перезапишет новый адрес.
export const finishTransition = () => {
  const t = active
  if (!t) return Promise.resolve()
  try {
    t.skipTransition()
  } catch {
    /* уже завершён */
  }
  return t.finished.catch(() => {})
}

let pendingTo = null

// ---------- предзагрузка разделов ----------

export const ROUTES = {
  '/c': () => import('../components/chat/ChatView'),
  '/work': () => import('../pages/Work'),
  '/tasks': () => import('../pages/Tasks'),
  '/crm': () => import('../pages/Crm'),
  '/calendar': () => import('../pages/Calendar'),
  '/feed': () => import('../pages/Feed'),
  '/wiki': () => import('../pages/Wiki'),
  '/people': () => import('../pages/People'),
  '/settings': () => import('../pages/Settings'),
  '/admin': () => import('../pages/Admin'),
}

const loaded = new Set()
export const prefetchRoute = (path) => {
  const key = Object.keys(ROUTES).find((k) => path === k || path.startsWith(`${k}/`))
  if (!key || loaded.has(key)) return
  loaded.add(key)
  ROUTES[key]().catch(() => loaded.delete(key))
}

// В свободное время — все разделы по очереди (если пользователь не экономит трафик).
export const prefetchAllRoutes = (isAdmin) => {
  if (studioSnapshot().performance || navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || '')) return
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 300))
  const queue = Object.keys(ROUTES).filter((path) => isAdmin || path !== '/admin')
  const next = () => {
    const key = queue.shift()
    if (!key) return
    prefetchRoute(key)
    idle(next, { timeout: 2000 })
  }
  const start = setTimeout(() => idle(next, { timeout: 2000 }), 2500)
  return () => { clearTimeout(start); queue.length = 0 }
}

/**
 * Обработчик клика по пункту меню: повторный клик по открытому разделу ничего не делает,
 * а клик во время анимации перехода переключает раздел сразу, без наложения анимаций.
 */
export const useNavClick = () => {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  return useCallback(
    (e, to) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      if (pathname === to) {
        e.preventDefault()
        return
      }
      if (transitionRunning() || pendingTo) {
        e.preventDefault()
        // Серия быстрых кликов: открываем только последний раздел, без второй анимации.
        pendingTo = to
        finishTransition().then(() => {
          if (pendingTo !== to) return
          pendingTo = null
          navigate(to)
        })
      }
    },
    [navigate, pathname],
  )
}

// Для программных переходов из меню «Ещё»: во время анимации — без второй анимации.
export const navigateSmooth = (navigate, to) => {
  if (!transitionRunning()) return navigate(to, { viewTransition: true })
  pendingTo = to
  finishTransition().then(() => {
    if (pendingTo !== to) return
    pendingTo = null
    navigate(to)
  })
}

// Раскрываем новую палитру из центра нажатой кнопки. Сеть не задерживает отрисовку.
export function revealAppearance(button, update, effect = 'radial') {
  if (studioSnapshot().motion === 'off' || studioSnapshot().performance || !document.startViewTransition || transitionRunning() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update()
    return
  }
  const rect = button.getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  const size = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  const root = document.documentElement
  root.dataset.reveal = studioSnapshot().motion === 'subtle' ? 'soft' : effect
  root.style.setProperty('--reveal-x', x + 'px')
  root.style.setProperty('--reveal-y', y + 'px')
  root.style.setProperty('--reveal-size', size + 'px')
  const cleanup = () => {
    delete root.dataset.reveal
    for (const prop of ['x', 'y', 'size']) root.style.removeProperty('--reveal-' + prop)
  }
  try {
    document.startViewTransition(() => { update() }).finished.then(cleanup, cleanup)
  } catch {
    cleanup()
    update()
  }
}
