// IDs are global across chats. Count rows relative to the first loaded page
// so prepending history and appending live messages keep existing block keys.
export function buildTimeline(messages, dayKey, dayLabel, anchorId) {
  const anchor = anchorId == null ? messages.length - 1 : messages.findIndex(m => m.id === anchorId)
  const origin = anchor < 0 ? 0 : anchor
  const days = []
  const seen = new Set()
  let day, block
  messages.forEach((m, i) => {
    const date = dayKey(m.created_at)
    if (day?.date !== date) {
      const key = seen.has(date) ? date + ':' + m.id : date
      seen.add(date)
      day = { date, key, label: dayLabel(m.created_at), blocks: [] }
      days.push(day)
      block = null
    }
    const bucket = typeof m.id === 'number' ? Math.floor((i - origin + 15) / 16) : 'pending'
    if (!block || block.bucket !== bucket || block.items.length === 16) {
      block = { bucket, key: bucket === 'pending' ? m.id : bucket, items: [] }
      day.blocks.push(block)
    }
    block.items.push({ m, i })
  })
  return days
}

export function trimChats(cache, maxChats, maxMessages) {
  let total = 0
  for (const entry of cache.values()) total += entry.messages.length
  while (cache.size > 1 && (cache.size > maxChats || total > maxMessages)) {
    const id = cache.keys().next().value
    total -= cache.get(id).messages.length
    cache.delete(id)
  }
}

// One observer pair per scroll pane. Record heights even after images load.
const panes = new WeakMap()
export function observeBlock(root, node, toggle) {
  let pane = panes.get(root)
  if (!pane) {
    const blocks = new Map()
    const visibility = new IntersectionObserver(entries => {
      for (const entry of entries) blocks.get(entry.target)?.toggle(entry.isIntersecting)
    }, { root, rootMargin: '1200px 0px' })
    const sizes = new ResizeObserver(entries => {
      let correction = 0
      const top = root.getBoundingClientRect().top
      for (const { target, contentRect } of entries) {
        const item = blocks.get(target)
        if (!item) continue
        const delta = contentRect.height - item.height
        if (delta && target.getBoundingClientRect().bottom <= top + delta) correction += delta
        item.height = contentRect.height
      }
      if (correction) root.scrollTop += correction
    })
    pane = { visibility, sizes, blocks }
    panes.set(root, pane)
  }
  pane.blocks.set(node, { toggle, height: node.getBoundingClientRect().height })
  pane.visibility.observe(node)
  pane.sizes.observe(node)
  return () => {
    pane.blocks.delete(node)
    pane.visibility.unobserve(node)
    pane.sizes.unobserve(node)
    if (!pane.blocks.size) {
      pane.visibility.disconnect()
      pane.sizes.disconnect()
      panes.delete(root)
    }
  }
}

export function recentMessages(messages, limit) {
  const result = []
  for (let i = messages.length - 1; i >= 0 && result.length < limit; i--) {
    if (typeof messages[i].id === 'number') result.push(messages[i])
  }
  return result.reverse()
}

export function nextExpiry(messages, now) {
  let next = Infinity
  for (const message of messages) {
    if (!message.expires_at) continue
    const time = Date.parse(message.expires_at)
    if (time > now && time < next) next = time
  }
  return next
}
