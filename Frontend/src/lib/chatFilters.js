import { tr } from './i18n.js'
// Один и тот же фильтр задаёт состав папки и область команды «Прочитать все».
export const CHAT_FILTERS = [
  { id: 'all', get label() { return tr('Все') }, icon: 'chats' },
  { id: 'unread', get label() { return tr('Непрочитанные') }, icon: 'unread', match: (c) => c.unread_count > 0 },
  { id: 'visas', get label() { return tr('Дела') }, icon: 'stamp' },
  { id: 'mentions', get label() { return tr('Упоминания') }, icon: 'mention', match: (c) => c.mentions > 0 && c.unread_count > 0 },
  { id: 'drafts', get label() { return tr('Черновики') }, icon: 'draft', match: (c) => c.type !== 'secret' && !!c.draft?.trim() },
  { id: 'direct', get label() { return tr('Личные') }, icon: 'user', match: (c) => !c.is_saved && (c.type === 'direct' || c.type === 'secret') },
  { id: 'group', get label() { return tr('Группы') }, icon: 'users', match: (c) => c.type === 'group' },
  { id: 'channel', get label() { return tr('Каналы') }, icon: 'megaphone', match: (c) => c.type === 'channel' },
  { id: 'archive', get label() { return tr('Архив') }, icon: 'archive' },
]

export const filterChats = (chats, id) => {
  const filter = CHAT_FILTERS.find((f) => f.id === id)
  const selected = chats.filter((c) => Boolean(c.is_archived) === (id === 'archive') && (!filter?.match || filter.match(c)))
  if (id === 'drafts') selected.sort((a, b) => (b.draft_at || '').localeCompare(a.draft_at || ''))
  return selected
}
