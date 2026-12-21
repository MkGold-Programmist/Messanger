// The closed hub needs only the expiry event. While open, tick at the
// next displayed minute boundary, recalculating after background throttling.
export function focusTimer(until, open, update, now = Date.now, schedule = setTimeout, cancel = clearTimeout) {
  let timer
  function tick() {
    const left = Math.max(0, until - now())
    update(Math.ceil(left / 60000))
    if (left > 0) {
      const delay = open ? left % 60000 || 60000 : left
      timer = schedule(tick, Math.min(delay, 2147483647))
    }
  }
  tick()
  return () => { if (timer != null) cancel(timer) }
}
