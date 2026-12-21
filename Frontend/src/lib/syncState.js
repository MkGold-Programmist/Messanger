// Only compare JSON returned by the API, never arbitrary React props.
export function sameData(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameData(a[key], b[key]))
}

export const retain = (current, next) => sameData(current, next) ? current : next

export function reconcileChats(current, next) {
  const byId = new Map(current.map(chat => [chat.id, chat]))
  const rows = next.map(chat => retain(byId.get(chat.id), chat))
  return rows.length === current.length && rows.every((chat, i) => chat === current[i]) ? current : rows
}

// History and live updates share numeric ids. Optimistic rows stay at the end.
// Sort only the incoming batch, preserving existing React keys and local fields.
export function mergeMessages(list, incoming) {
  if (!incoming.length) return list
  const changes = new Map()
  for (const row of incoming) {
    changes.set(row.id, changes.has(row.id) ? { ...changes.get(row.id), ...row } : row)
  }
  const batch = [...changes.values()].sort((a, b) => a.id - b.id)
  const result = []
  let pos = 0
  let changed = false
  for (const row of batch) {
    while (pos < list.length && typeof list[pos].id === 'number' && list[pos].id < row.id) {
      result.push(list[pos++])
    }
    if (list[pos]?.id === row.id) {
      const old = list[pos++]
      const merged = retain(old, { ...old, ...row })
      result.push(merged)
      if (merged !== old) changed = true
    } else {
      result.push(row)
      changed = true
    }
  }
  if (!changed) return list
  for (; pos < list.length; pos++) result.push(list[pos])
  return result
}

export function readCounter(state) {
  const marks = Object.values(state).sort((a, b) => a - b)
  return message => {
    if (!message.sender || typeof message.id !== 'number') return 0
    let lo = 0, hi = marks.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (marks[mid] < message.id) lo = mid + 1
      else hi = mid
    }
    return marks.length - lo - Number(state[message.sender.id] >= message.id)
  }
}
