import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icon'

/**
 * Горизонтальная лента (вкладки, папки, карточки), которую удобно листать на компьютере:
 *  • колесо мыши листает вбок (если ленте есть куда ехать, иначе прокручивается страница);
 *  • ленту можно тянуть мышью — клик после перетаскивания не срабатывает;
 *  • по краям — мягкое затухание и стеклянные стрелки (только там, где есть мышь);
 *  • выбранный элемент ([aria-selected=true]) сам подъезжает в видимую область;
 *  • pill: подсветка плавно переезжает под выбранную вкладку.
 * Всё анимируется через transform/opacity; позиции считаются только при смене
 * выбора или размера, а не на каждом кадре.
 */
const scrollBehavior = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
const ACTIVE = '[aria-selected="true"], [data-active="true"]'

const HScroll = ({ children, className = '', innerClassName = '', activeKey, pill = false, pillClassName = 'select-grad glow-accent', arrows = true, label, role }) => {
  const ref = useRef(null)
  const pillRef = useRef(null)
  const [edges, setEdges] = useState({ l: false, r: false })
  const frame = useRef(0)

  const measure = useCallback(() => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      const l = el.scrollLeft > 2
      const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
      setEdges((e) => (e.l === l && e.r === r ? e : { l, r }))
    })
  }, [])

  // Таблетка: ставим заново, только если выбранная вкладка реально сдвинулась
  // или изменилась — частые перерисовки родителя не обрывают анимацию переезда.
  const lastPill = useRef('')
  const placePill = useCallback((animate) => {
    const el = ref.current
    const p = pillRef.current
    if (!el || !p) return
    const a = el.querySelector(ACTIVE)
    if (!a) { p.style.opacity = '0'; lastPill.current = ''; return }
    const key = `${a.offsetLeft},${a.offsetTop},${a.offsetWidth},${a.offsetHeight}`
    if (key === lastPill.current) return
    const instant = !animate || !lastPill.current
    lastPill.current = key
    if (instant) p.style.transition = 'none'
    p.style.opacity = '1'
    p.style.width = `${a.offsetWidth}px`
    p.style.height = `${a.offsetHeight}px`
    p.style.transform = `translate3d(${a.offsetLeft}px, ${a.offsetTop}px, 0)`
    if (instant) { void p.offsetWidth; p.style.transition = '' }
  }, [])

  // Колесо мыши → горизонтальная прокрутка. Слушатель не пассивный, чтобы
  // остановить прокрутку страницы, но только когда ленте самой есть куда ехать.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e) => {
      if (e.ctrlKey || el.scrollWidth <= el.clientWidth) return
      const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : 0
      if (!d) return
      const step = e.deltaMode === 1 ? d * 32 : d
      const max = el.scrollWidth - el.clientWidth
      if ((step < 0 && el.scrollLeft <= 0) || (step > 0 && el.scrollLeft >= max - 1)) return
      e.preventDefault()
      el.scrollLeft += step
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Перетаскивание мышью. Захват указателя — только после сдвига на 5px,
  // иначе обычный клик по вкладке перестал бы попадать в кнопку.
  const onPointerDown = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    const el = ref.current
    if (!el || el.scrollWidth <= el.clientWidth) return
    const startX = e.clientX
    const start = el.scrollLeft
    let dragging = false
    const move = (ev) => {
      const dx = ev.clientX - startX
      if (!dragging && Math.abs(dx) < 5) return
      if (!dragging) { dragging = true; el.dataset.dragging = 'true' }
      el.scrollLeft = start - dx
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (!dragging) return
      delete el.dataset.dragging
      // Глотаем клик, который браузер пришлёт после отпускания кнопки.
      const stop = (ce) => { ce.stopPropagation(); ce.preventDefault() }
      el.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 0)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  // Размеры: края, таблетка. ResizeObserver — на контейнер и на каждый элемент
  // (счётчик в вкладке меняет её ширину).
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { measure(); placePill(false) })
    ro.observe(el)
    for (const c of el.children) ro.observe(c)
    return () => ro.disconnect()
  }, [measure, placePill, children])

  // Смена выбора: таблетка переезжает, выбранное подъезжает в видимую область.
  const first = useRef(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    placePill(!first.current)
    const a = el.querySelector(ACTIVE)
    if (a) {
      const pad = 36
      const left = a.offsetLeft - pad
      const right = a.offsetLeft + a.offsetWidth + pad - el.clientWidth
      const target = el.scrollLeft > left ? left : el.scrollLeft < right ? right : null
      if (target !== null) el.scrollTo({ left: Math.max(0, target), behavior: first.current ? 'auto' : scrollBehavior() })
    }
    first.current = false
  }, [activeKey, placePill])

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const nudge = (dir) => {
    const el = ref.current
    if (el) el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: scrollBehavior() })
  }

  return (
    <div className={`hscroll relative group/hs min-w-0 ${className}`} data-l={edges.l} data-r={edges.r}>
      <div
        ref={ref}
        onScroll={measure}
        onPointerDown={onPointerDown}
        role={role}
        aria-label={label}
        className={`hscroll-track relative flex overflow-x-auto no-scrollbar overscroll-x-contain ${innerClassName}`}
      >
        {pill && <span ref={pillRef} aria-hidden="true" className={`hscroll-pill absolute left-0 top-0 rounded-full pointer-events-none opacity-0 ${pillClassName}`} />}
        {children}
      </div>
      {arrows && (
        <>
          <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(-1)} className={`hscroll-arrow left-0 ${edges.l ? 'is-on' : ''}`}>
            <Icon name="back" className="w-4 h-4" strokeWidth={2.4} />
          </button>
          <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(1)} className={`hscroll-arrow right-0 ${edges.r ? 'is-on' : ''}`}>
            <Icon name="back" className="w-4 h-4 rotate-180" strokeWidth={2.4} />
          </button>
        </>
      )}
    </div>
  )
}

export default HScroll
