import { tr } from '../../lib/i18n.js'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { timeHM, dayLabel } from '../../lib/format'
import { useChats } from '../../context/ChatsContext'
import { useApp } from '../../context/AppContext'
import { Avatar, Empty, Modal, Spinner } from '../ui/kit'
import Icon from '../ui/Icon'
import { getQuickReaction } from '../../lib/rich'
import { measureFrom } from '../../lib/perfmark'

const EmojiPanel = lazy(() => import('./EmojiPanel'))
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '🔥', '✅']

// Копия пузыря для «фокуса»: без id, анимаций появления и интерактивности.
const cloneBubble = (el) => {
  const c = el.cloneNode(true)
  c.removeAttribute('id')
  c.removeAttribute('data-bubble')
  c.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
  c.classList.remove('msg-new-out', 'msg-new-in')
  c.style.maxWidth = 'none'
  c.style.width = '100%'
  c.style.margin = '0'
  c.querySelectorAll('video, audio').forEach((v) => {
    v.removeAttribute('autoplay')
    v.muted = true
  })
  return c
}

const GAP = 8
const hideNode = (node, hide) => {
  if (node) node.style.visibility = hide ? 'hidden' : ''
}
const EDGE = 10

export const ContextMenu = ({ state, actions, onReact, onClose }) => {
  const ref = useRef(null)
  const pillRef = useRef(null)
  const listRef = useRef(null)
  const cloneRef = useRef(null)
  // Фокус-режим (нажатие/долгое нажатие): сообщение «всплывает» над размытым фоном.
  const [rect] = useState(() => (state.el?.isConnected ? state.el.getBoundingClientRect() : null))
  const focus = !!rect
  const [pos, setPos] = useState({ left: state.x, top: state.y })
  const [lay, setLay] = useState(null)
  const [settled, setSettled] = useState(false)
  const [allEmoji, setAllEmoji] = useState(false) // «+» — реакция любым эмодзи
  const [listSize, setListSize] = useState(0)

  // Список действий сменился панелью эмодзи (или она догрузилась) — пересчитать раскладку.
  useEffect(() => {
    const el = listRef.current
    if (!focus || !el || typeof ResizeObserver !== 'function') return undefined
    const ro = new ResizeObserver(() => setListSize(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [focus, allEmoji])

  useLayoutEffect(() => {
    if (focus) return
    const el = ref.current
    if (!el) return
    const { innerWidth: w, innerHeight: h } = window
    const r = el.getBoundingClientRect()
    if (state.touch) {
      // На телефоне меню не должно оказаться под пальцем: ставим его выше или ниже точки касания.
      const left = Math.min(Math.max(8, state.x - r.width / 2), w - r.width - 8)
      const below = state.y + 28
      const top = below + r.height < h - 8 ? below : Math.max(8, state.y - r.height - 28)
      setPos({ left, top })
      return
    }
    setPos({ left: Math.min(Math.max(8, state.x), w - r.width - 8), top: Math.min(Math.max(8, state.y), h - r.height - 8) })
  }, [state.x, state.y, state.touch, focus])

  // Раскладка фокуса: реакции над сообщением, действия под ним; всё вместе
  // сдвигается так, чтобы поместиться на экране.
  useLayoutEffect(() => {
    if (!focus) return
    const holder = cloneRef.current
    const src = state.el
    if (holder && src && !holder.firstChild) holder.appendChild(cloneBubble(src))
    const { innerWidth: w, innerHeight: h } = window
    const pillH = pillRef.current ? pillRef.current.offsetHeight + GAP : 0
    const listW = listRef.current?.offsetWidth || 240
    const listH = listRef.current?.offsetHeight || 0
    const room = h - EDGE * 2 - pillH - GAP - Math.min(listH, h * 0.5)
    const bubbleH = Math.min(rect.height, Math.max(120, room))
    const total = pillH + bubbleH + GAP + listH
    let top = rect.top - pillH
    top = Math.min(top, h - EDGE - total)
    top = Math.max(EDGE, top)
    const mine = src?.classList.contains('bubble-out') || rect.left + rect.width / 2 > w / 2
    const side = (width) => Math.min(Math.max(EDGE, mine ? rect.right - width : rect.left), w - width - EDGE)
    setLay({
      pillTop: top,
      bubbleTop: top + pillH,
      bubbleH,
      listTop: Math.min(top + pillH + bubbleH + GAP, h - EDGE - listH),
      pillLeft: side(pillRef.current?.offsetWidth || 0),
      listLeft: side(listW),
      origin: mine ? 'right' : 'left',
    })
    // Оригинал прячем, пока над ним висит копия.
    hideNode(src, true)
    const raf = requestAnimationFrame(() => setSettled(true))
    return () => {
      cancelAnimationFrame(raf)
      hideNode(src, false)
    }
  }, [focus, rect, state.el, listSize])

  // Замер: сколько прошло от нажатия до показа меню (MENU в «Скорости приложения»).
  useEffect(() => {
    measureFrom('MENU', state.t0)
  }, [state.t0])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    const onResize = () => onClose()
    window.addEventListener('keydown', onKey)
    if (focus) window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [onClose, focus])

  // Первые мгновения после открытия фон не реагирует: это ещё «хвост» нажатия.
  const [openedAt] = useState(() => Date.now())
  const fresh = () => Date.now() - openedAt < (state.el ? 350 : 600)
  // Меню открыто одним нажатием, и сразу пришло второе — это двойное нажатие: быстрая реакция.
  const doubleTap = () => {
    if (!state.tap || !onReact || Date.now() - openedAt > 320) return false
    onReact(getQuickReaction())
    onClose()
    return true
  }
  const closeIfIntended = (e) => {
    e.preventDefault()
    if (doubleTap()) return
    if (!fresh()) onClose()
  }
  const touchOverlay = (e) => {
    if (!fresh()) return
    e.preventDefault() // хвост нажатия не должен стать «кликом» по фону
    doubleTap()
  }

  const pill = onReact && (
    <div ref={pillRef} role="group" aria-label={tr("Реакции")} style={focus && lay ? { position: 'absolute', top: lay.pillTop, left: lay.pillLeft, transformOrigin: `${lay.origin} bottom` } : undefined} className={`flex justify-between gap-0.5 p-1.5 rounded-full border border-glass ${focus ? 'ctx-pill ctx-panel w-max' : 'glass-strong mb-1.5'}`} onClick={(e) => e.stopPropagation()}>
      {QUICK_REACTIONS.map((e, i) => (
        <button key={e} type="button" aria-label={tr("Реакция {value0}", { value0: e })} onClick={() => { onReact(e); onClose() }} style={{ animationDelay: `${40 + i * 28}ms` }} className="w-9 h-9 rounded-full text-xl hover:bg-hover hover:scale-125 active:scale-90 transition pop-stagger cursor-pointer">
          {e}
        </button>
      ))}
      <button type="button" aria-label={tr("Все реакции")} aria-expanded={allEmoji} onClick={() => setAllEmoji((v) => !v)} style={{ animationDelay: `${40 + QUICK_REACTIONS.length * 28}ms` }} className={`w-9 h-9 rounded-full grid place-items-center text-muted hover:bg-hover active:scale-90 transition pop-stagger cursor-pointer ${allEmoji ? 'bg-hover rotate-45' : ''}`}>
        <Icon name="plus" className="w-5 h-5" />
      </button>
    </div>
  )
  const list = allEmoji ? (
    <div ref={listRef} style={focus && lay ? { position: 'absolute', top: lay.listTop, left: lay.listLeft, transformOrigin: `${lay.origin} top` } : undefined} className={`rounded-2xl border border-glass pb-1 ${focus ? 'ctx-list ctx-panel w-[min(92vw,340px)]' : 'glass-strong'}`} onClick={(e) => e.stopPropagation()}>
      <Suspense fallback={<div className="h-72" />}>
        <EmojiPanel onPick={(e) => { onReact(e); onClose() }} />
      </Suspense>
    </div>
  ) : (
    <div ref={listRef} role="menu" aria-label={tr("Действия с сообщением")} style={focus && lay ? { position: 'absolute', top: lay.listTop, left: lay.listLeft, transformOrigin: `${lay.origin} top` } : undefined} className={`py-1.5 rounded-2xl border border-glass max-h-[min(50dvh,460px)] overflow-y-auto overscroll-contain ${focus ? 'ctx-list ctx-panel w-60' : 'glass-strong'}`} onClick={(e) => e.stopPropagation()}>
      {actions.map((a, i) => (
        <button
          key={a.label}
          type="button"
          role="menuitem"
          onClick={() => { a.run(); onClose() }}
          style={focus ? { animationDelay: `${60 + i * 18}ms` } : undefined}
          className={`w-full flex items-center gap-3 px-4 py-2.5 text-left text-[14px] font-semibold hover:bg-hover active:bg-hover cursor-pointer ${focus ? 'ctx-item' : ''} ${a.danger ? 'text-danger' : ''}`}
        >
          <Icon name={a.icon} aria-hidden="true" className={`w-[18px] h-[18px] shrink-0 ${a.danger ? '' : 'text-muted'}`} />
          {a.label}
        </button>
      ))}
    </div>
  )

  if (focus) {
    const dy = lay ? lay.bubbleTop - rect.top : 0
    return (
      <div className={`ctx-focus fixed inset-0 z-[85] ${lay ? '' : 'invisible'}`} onClick={closeIfIntended} onContextMenu={closeIfIntended} onTouchEnd={touchOverlay}>
        <div className="ctx-dim absolute inset-0" aria-hidden="true" />
        <div
          ref={cloneRef}
          aria-hidden="true"
          className="ctx-bubble absolute flex flex-col pointer-events-none"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            maxHeight: lay?.bubbleH,
            overflow: lay && lay.bubbleH < rect.height ? 'hidden' : 'visible',
            transform: settled ? `translateY(${dy}px) scale(1.015)` : 'none',
          }}
        />
        {pill}
        {list}
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-[85] bg-black/10 dark:bg-black/30 animate-fade" onClick={closeIfIntended} onContextMenu={closeIfIntended} onTouchEnd={touchOverlay}>
      <div ref={ref} style={pos} className="absolute w-64 animate-pop" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
        {pill}
        {list}
      </div>
    </div>
  )
}

export const ViewsModal = ({ messageId, onClose }) => {
  const [data, setData] = useState(null)
  useEffect(() => {
    if (!messageId) return
    setData(null)
    api.get(`/api/messages/${messageId}/views`).then(setData).catch(() => setData({ read: [], unread: [] }))
  }, [messageId])

  const Row = ({ u, read }) => (
    <li className="flex items-center gap-3 py-2">
      <Avatar src={u.avatar} name={u.display_name} id={u.id} size={38} />
      <span className="flex-1 min-w-0">
        <span className="block font-semibold truncate">{u.display_name}</span>
        {u.opened_at && (
          <span className="block text-xs text-seal font-semibold">
            <Icon name="lock" className="w-3 h-3 inline -mt-0.5" /> {tr("открыл(а)")} {dayLabel(u.opened_at).toLowerCase()} {tr("в")} {timeHM(u.opened_at)}
          </span>
        )}
      </span>
      <Icon name={read ? 'checks' : 'check'} className={`w-4 h-4 ${read ? 'text-accent-ink' : 'text-faint'}`} />
    </li>
  )

  return (
    <Modal open={!!messageId} onClose={onClose} title={tr("Просмотры")}>
      {!data ? (
        <div className="py-8 grid place-items-center"><Spinner /></div>
      ) : (
        <div className="space-y-4">
          {data.is_confidential && (
            <p className="text-[13px] text-seal bg-seal-soft rounded-xl px-3 py-2">{tr("Конфиденциальное сообщение: видно, кто и когда его открыл.")}</p>
          )}
          <section>
            <h3 className="text-[13px] font-bold text-muted">{tr("Прочитали ·")} {data.read.length}</h3>
            {data.read.length ? <ul>{data.read.map((u) => <Row key={u.id} u={u} read />)}</ul> : <p className="text-sm text-muted py-2">{tr("Пока никто")}</p>}
          </section>
          {data.unread.length > 0 && (
            <section>
              <h3 className="text-[13px] font-bold text-muted">{tr("Не прочитали ·")} {data.unread.length}</h3>
              <ul>{data.unread.map((u) => <Row key={u.id} u={u} />)}</ul>
            </section>
          )}
        </div>
      )}
    </Modal>
  )
}

export const ForwardModal = ({ message, onClose, onDone }) => {
  const { chats } = useChats()
  const { toast } = useApp()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(null)
  const list = chats.filter((c) => c.can_post && c.title.toLowerCase().includes(q.toLowerCase()))

  // Одно сообщение или пачка (режим выбора) — пересылаем по порядку, как они шли в чате.
  const items = Array.isArray(message) ? [...message].sort((a, b) => a.id - b.id) : message ? [message] : []
  const forward = async (chat) => {
    setBusy(chat.id)
    try {
      for (const m of items) await api.post(`/api/chats/${chat.id}/messages`, { forward_message_id: m.id })
      onDone(chat, items.length)
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal open={items.length > 0} onClose={onClose} title={items.length > 1 ? tr("Переслать {value0} в…", { value0: items.length }) : tr("Переслать в…")}>
      <input
        className="w-full h-10 px-3.5 mb-2 rounded-xl bg-raised border border-line outline-none focus:border-accent"
        placeholder={tr("Поиск чата")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      {list.length === 0 ? (
        <Empty title={tr("Нет подходящих чатов")} />
      ) : (
        <ul className="-mx-2">
          {list.map((c) => (
            <li key={c.id}>
              <button type="button" disabled={!!busy} onClick={() => forward(c)} className="w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-hover text-left cursor-pointer">
                <Avatar src={c.avatar} name={c.title} id={c.id} size={42} saved={c.is_saved} group={c.type === 'group'} />
                <span className="flex-1 font-semibold truncate">{c.title}</span>
                {busy === c.id && <Spinner className="w-4 h-4" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
