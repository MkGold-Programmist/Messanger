// One in-flight request per chat, coalescing newer reads during backoff.
export function createReadReceipts(send, apply, schedule = setTimeout, cancel = clearTimeout) {
  const entries = new Map()

  function flush(id, entry) {
    if (entry.request || entry.timer != null || entry.paused || entry.target <= entry.confirmed) return
    const target = entry.target
    entry.request = send(id, target).then(result => {
      if (entries.get(id) !== entry || entry.paused) return
      entry.confirmed = Math.max(target, result?.last_read_id || 0)
      entry.failures = 0
      apply(id, entry.confirmed)
    }).catch(error => {
      if (entries.get(id) !== entry || entry.paused) return
      const status = error.status
      if (status && status !== 408 && status !== 429 && status < 500) {
        entries.delete(id)
        return
      }
      const delay = Math.max(1000 * 2 ** Math.min(entry.failures++, 5), Number(error.retryAfter) * 1000 || 0)
      entry.timer = schedule(() => {
        entry.timer = null
        if (entries.get(id) === entry) return flush(id, entry)
      }, Math.min(delay, 2147483647))
    }).finally(() => {
      entry.request = null
      if (entries.get(id) === entry) flush(id, entry)
    })
    return entry.request
  }

  function read(id, target) {
    if (!target) return
    let entry = entries.get(id)
    if (!entry) {
      entry = { target: 0, confirmed: 0, failures: 0 }
      entries.set(id, entry)
    }
    if (entry.paused) return
    entry.target = Math.max(entry.target, target)
    return flush(id, entry)
  }

  // An explicit "mark unread" must be the last write, even during a retry.
  async function unread(id, write) {
    const entry = entries.get(id) || {}
    entries.set(id, entry)
    entry.paused = true
    if (entry.timer != null) cancel(entry.timer)
    try {
      await entry.request
      if (entries.get(id) === entry) return await write()
    } finally {
      if (entries.get(id) === entry) entries.delete(id)
    }
  }

  function reset() {
    for (const entry of entries.values()) if (entry.timer != null) cancel(entry.timer)
    entries.clear()
  }
  return { read, unread, reset }
}

export function confirmedReadPatch(chat, id) {
  const last_read_id = Math.max(chat.last_read_id || 0, id)
  if (chat.last_message?.id > id) return { last_read_id }
  return { last_read_id, unread_count: 0, mentions: 0 }
}
