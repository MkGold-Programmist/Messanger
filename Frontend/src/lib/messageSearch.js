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
  const removeOnly = reactions.some(r=>r.emoji===emoji && r.mine)
  const next = reactions.flatMap(r=>{
    const count=r.count-(r.mine?1:0)
    return count>0?[{...r,count,mine:false,user_ids:(r.user_ids||[]).filter(id=>id!==userId)}]:[]
  })
  if(removeOnly)return next
  const target=next.find(r=>r.emoji===emoji)
  return target?next.map(r=>r===target?{...r,count:r.count+1,mine:true,user_ids:[...r.user_ids,userId]}:r):[...next,{emoji,count:1,mine:true,user_ids:[userId]}]
}
