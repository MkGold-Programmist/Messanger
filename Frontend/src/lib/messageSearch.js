// Полуночь в локальном времени пользователя. В день перевода часов бывает 23 или 25 часов.
export function localDayRange(day) {
  if (!day) return {}
  const start = new Date(day + 'T00:00:00')
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  if (!Number.isFinite(end.getTime())) return {}
  return { start: start.toISOString(), end: end.toISOString() }
}

export function toggleReaction(reactions, emoji, userId) {
  if (!reactions.some((r) => r.emoji === emoji)) {
    return [...reactions, { emoji, count: 1, mine: true, user_ids: [userId] }]
  }
  return reactions.flatMap((r) => {
    if (r.emoji !== emoji) return [r]
    const count = r.count + (r.mine ? -1 : 1)
    const others = (r.user_ids || []).filter((id) => id !== userId)
    return count ? [{ ...r, mine: !r.mine, count, user_ids: r.mine ? others : [...others, userId] }] : []
  })
}
