import { getLocale } from './i18n.js'
// Свои папки чатов (как в Telegram) и «Не беспокоить» на время.
import { api } from './api'

export const FOLDER_TYPES = [
  ['direct', 'Личные чаты'],
  ['group', 'Группы'],
  ['channel', 'Каналы'],
  ['unread', 'Все непрочитанные'],
]

export const FOLDER_EMOJI = ['📁', '💼', '⭐', '🔥', '🚀', '📌', '🛠️', '📊', '🤝', '🏠', '🎯', '💬']

export const inFolder = (folder, chat) => {
  if (chat.is_archived) return false
  if (folder.chat_ids.includes(chat.id)) return true
  const inc = folder.include || []
  if (inc.includes('unread') && chat.unread_count > 0) return true
  if (inc.includes('direct') && (chat.type === 'direct' || chat.type === 'secret') && !chat.is_saved) return true
  if (inc.includes('group') && chat.type === 'group') return true
  if (inc.includes('channel') && chat.type === 'channel') return true
  return false
}

export const MUTE_OPTIONS = [
  [3600, 'На 1 час'],
  [8 * 3600, 'На 8 часов'],
  [86400, 'На 1 день'],
  [7 * 86400, 'На неделю'],
  [-1, 'Навсегда'],
]

export const mutedLabel = (chat) => {
  if (!chat.is_muted) return ''
  if (!chat.muted_until) return 'выключены'
  const d = new Date(chat.muted_until)
  const sameDay = d.toDateString() === new Date().toDateString()
  return `выключены до ${sameDay ? '' : d.toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' }) + ' '}${d.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' })}`
}

export const setMute = (chatId, seconds) => api.patch(`/api/chats/${chatId}/prefs`, { mute_for: seconds })

export const readAll = (chatIds) => api.post('/api/chats/read-all', { chat_ids: chatIds ?? null })
