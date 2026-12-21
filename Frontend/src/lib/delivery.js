// One pass over a FIFO snapshot. A chat-specific pause must not stall other chats.
export function createDelivery(now = Date.now) {
  const delayed = new Map()
  let blockedUntil = 0
  let failures = 0

  function postpone(error, chatId) {
    const seconds = Number(error.retryAfter)
    const hint = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0
    if (error.status === 429 && error.chatLimited) {
      delayed.set(chatId, now() + (hint || 15000))
      return
    }
    failures = Math.min(6, failures + 1)
    blockedUntil = now() + Math.max(hint, error.status === 429 ? 15000 : 0, 1000 * 2 ** failures)
  }

  async function drain(items, active, send, finish) {
    for (const item of items) {
      if (!active() || blockedUntil > now()) break
      if ((delayed.get(item.chatId) || 0) > now()) continue
      delayed.delete(item.chatId)
      let saved
      try {
        saved = await send(item)
      } catch (error) {
        if (!active()) return
        const status = error.status
        if (!status || [401, 408, 429].includes(status) || status >= 500) {
          postpone(error, item.chatId)
          continue
        }
        finish(item, null, error)
        continue
      }
      if (!active()) return
      failures = 0
      finish(item, saved)
    }
  }

  function nextDelay(items) {
    let next = Infinity
    for (const item of items) {
      next = Math.min(next, Math.max(blockedUntil, delayed.get(item.chatId) || 0))
    }
    return Math.max(0, next - now())
  }

  return { drain, nextDelay }
}
