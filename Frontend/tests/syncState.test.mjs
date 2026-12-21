import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeMessages, reconcileChats, readCounter, retain } from '../src/lib/syncState.js'

test('unchanged sync keeps array identity and only changed chats get new objects', () => {
  const chats = Array.from({ length: 1000 }, (_, id) => ({ id, typing: [], last_message: { id, text: 'hi' } }))
  const next = structuredClone(chats)
  assert.equal(reconcileChats(chats, next), chats)
  next[50].typing.push('Alice')
  const changed = reconcileChats(chats, next)
  assert.equal(changed.filter((chat, i) => chat !== chats[i]).length, 1)
  assert.deepEqual(reconcileChats(changed, [next[4], next[1]]), [chats[4], chats[1]])
  assert.notEqual(retain({ a: 1 }, { b: 1 }).b, undefined)
})

test('overlapping sync and history preserve keys, optimistic rows and unchanged messages', () => {
  const history = Array.from({ length: 10000 }, (_, i) => ({ id: 2 * i + 2, text: 'ok' }))
  history[0]._key = 'tmp-1'
  history.push({ id: 'tmp-2', pending: true })
  assert.equal(mergeMessages(history, [{ id: 2, text: 'ok' }]), history)
  const updated = mergeMessages(history, [{ id: 20001 }, { id: 3 }, { id: 1 }, { id: 2, text: 'new' }, { id: 2, edited: true }])
  assert.deepEqual(updated.slice(0, 4).map(m => m.id), [1, 2, 3, 4])
  assert.deepEqual(updated[1], { id: 2, text: 'new', edited: true, _key: 'tmp-1' })
  assert.equal(updated[3], history[1])
  assert.equal(updated.at(-2).id, 20001)
  assert.equal(updated.at(-1), history.at(-1))
})

test('indexed read counts match direct scans, including equal marks and departed authors', () => {
  const state = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => ['u' + i, i % 64]))
  const count = readCounter(state)
  for (const id of [1, 30, 63, 99]) {
    for (const sender of ['u0', 'u63', 'former']) {
      assert.equal(count({ id, sender: { id: sender } }), Object.entries(state).filter(([uid, mark]) => uid !== sender && mark >= id).length)
    }
  }
  assert.equal(count({ id: 'tmp-1', sender: { id: 'u1' } }), 0)
  assert.equal(count({ id: 1 }), 0)
})
