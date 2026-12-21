export const REPLY_THRESHOLD = 55

// A diagonal scroll should not trigger reply. Resist movement beyond the threshold.
export function replyOffset(dx, dy) {
  if (dx >= -8 || Math.abs(dy) >= 30 || Math.abs(dy) > -dx * 0.75) return 0
  const distance = -dx
  return distance <= REPLY_THRESHOLD ? dx :
    -(REPLY_THRESHOLD + 20 * (1 - Math.exp(-(distance - REPLY_THRESHOLD) / 34)))
}

export function motionLevel(root = document.documentElement) {
  if (root.dataset.cwPerformance === 'true' || root.dataset.cwMotion === 'off' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'off'
  return root.dataset.cwMotion === 'subtle' ? 'subtle' : 'full'
}
