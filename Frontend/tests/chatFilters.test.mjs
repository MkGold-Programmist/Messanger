import test from 'node:test'
import assert from 'node:assert/strict'
import { filterChats } from '../src/lib/chatFilters.js'

const chats = [
  { id: 'team', type: 'group', unread_count: 3, mentions: 1, draft: 'Привет', draft_at: '2026-01-02' },
  { id: 'private', type: 'secret', draft: 'old', unread_count: 0, mentions: 1 },
  { id: 'saved', type: 'direct', is_saved: true, draft: '  ' },
  { id: 'news', type: 'channel', unread_count: 1 },
  { id: 'peer', type: 'direct', draft: 'План', draft_at: '2026-01-03' },
  { id: 'past', type: 'channel', is_archived: true, unread_count: 2, draft: 'Архив', mentions: 1 },
]
const ids = (filter) => filterChats(chats, filter).map((chat) => chat.id)

test('Архив не попадает в активные папки и массовое прочтение', () => {
  assert.deepEqual(ids('archive'), ['past'])
  assert.deepEqual(ids('unread'), ['team', 'news'])
  assert.deepEqual(ids('mentions'), ['team'])
  assert.deepEqual(ids('channel'), ['news'])
})

test('Черновики упорядочены по времени и не включают секретные чаты', () => {
  assert.deepEqual(ids('drafts'), ['peer', 'team'])
  assert.deepEqual(ids('all'), ['team', 'private', 'saved', 'news', 'peer'])
})

test('Личные включают секретные чаты и исключают Избранное', () => {
  assert.deepEqual(ids('direct'), ['private', 'peer'])
})
