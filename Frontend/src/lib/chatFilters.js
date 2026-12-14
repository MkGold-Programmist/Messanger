// Один и тот же фильтр задаёт состав папки и область команды «Прочитать все».
export const CHAT_FILTERS = [
  { id: 'all', label: 'Все', icon: 'chats' },
  { id: 'unread', label: 'Непрочитанные', icon: 'unread', match: (c) => c.unread_count > 0 },
  { id: 'visas', label: 'Дела', icon: 'stamp' },
  { id: 'mentions', label: 'Упоминания', icon: 'mention', match: (c) => c.mentions > 0 && c.unread_count > 0 },
  { id: 'drafts', label: 'Черновики', icon: 'draft', match: (c) => c.type !== 'secret' && !!c.draft?.trim() },
  { id: 'direct', label: 'Личные', icon: 'user', match: (c) => !c.is_saved && (c.type === 'direct' || c.type === 'secret') },
  { id: 'group', label: 'Группы', icon: 'users', match: (c) => c.type === 'group' },
  { id: 'channel', label: 'Каналы', icon: 'megaphone', match: (c) => c.type === 'channel' },
  { id: 'archive', label: 'Архив', icon: 'archive' },
]

export const filterChats = (chats, id) => {
  const filter = CHAT_FILTERS.find((f) => f.id === id)
  const selected = chats.filter((c) => Boolean(c.is_archived) === (id === 'archive') && (!filter?.match || filter.match(c)))
  if (id === 'drafts') selected.sort((a, b) => (b.draft_at || '').localeCompare(a.draft_at || ''))
  return selected
}
