import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTimeline } from '../src/lib/timeline.js'
import { createReadReceipts, confirmedReadPatch } from '../src/lib/readReceipts.js'
import { focusTimer } from '../src/lib/focusTimer.js'
import { searchRemote } from '../src/lib/search.js'

test('sparse IDs cost the same as dense IDs and live appends preserve existing blocks', () => {
  for (const step of [1, 4, 16, 50]) {
    const list = Array.from({ length: 10000 }, (_, i) => ({ id: i * step + 1, created_at: 'today' }))
    const anchor = list[9919].id
    const blocks = rows => buildTimeline(rows, String, String, anchor)[0].blocks
    const all = blocks(list)
    assert.equal(all.length, 625)
    const original = blocks(list.slice(9800, 9920))
    const keys = new Map(all.flatMap(b => b.items.map(({ m }) => [m.id, b.key])))
    for (const b of original) for (const { m } of b.items) assert.equal(keys.get(m.id), b.key)
  }
})

function clock() {
  let now = 0
  const pending = new Map()
  return {
    now: () => now, pending,
    schedule(fn, delay) { pending.set(fn, delay); return fn },
    cancel(fn) { pending.delete(fn) },
    async advance(ms) {
      now += ms
      const [fn, delay] = pending.entries().next().value
      assert.ok(delay <= ms)
      pending.delete(fn)
      await fn()
    },
  }
}

test('retry only the highest read ID and patch only on acknowledgement', async () => {
  const t = clock(), sent = [], applied = []
  const queue = createReadReceipts(async (_, id) => {
    sent.push(id)
    if (sent.length === 1) throw { status: 429, retryAfter: '7' }
    return { last_read_id: id }
  }, (_, id) => applied.push(id), t.schedule, t.cancel)
  await queue.read('a', 3)
  queue.read('a', 8)
  queue.read('a', 4)
  assert.deepEqual(applied, [])
  assert.deepEqual([...t.pending.values()], [7000])
  await t.advance(7000)
  await queue.read('a', 8)
  assert.deepEqual(sent, [3, 8])
  assert.deepEqual(applied, [8])
  assert.deepEqual(confirmedReadPatch({ last_message: { id: 10 } }, 8), { last_read_id: 8 })
})

test('explicit unread follows any pending write and cancels pending retries', async () => {
  let resolve
  const writes = []
  const queue = createReadReceipts(() => new Promise(done => { resolve = done }), assert.fail)
  queue.read('a', 5)
  const result = queue.unread('a', () => writes.push('unread'))
  queue.read('a', 7)
  assert.deepEqual(writes, [])
  resolve({ last_read_id: 5 })
  await result
  assert.deepEqual(writes, ['unread'])
})

test('session reset cancels network retries and ignores late responses', async () => {
  const t = clock()
  let resolve
  const queue = createReadReceipts(async id => {
    if (id === 'offline') throw { status: 0 }
    return new Promise(done => { resolve = done })
  }, assert.fail, t.schedule, t.cancel)
  await queue.read('offline', 4)
  assert.equal(t.pending.size, 1)
  const late = queue.read('slow', 9)
  queue.reset()
  resolve({ last_read_id: 9 })
  await late
  assert.equal(t.pending.size, 0)
})

test('offline, server failure, incomplete results and empty success are distinct', async () => {
  const fail = status => async () => { throw { status } }
  assert.equal((await searchRemote('test', fail(0))).error, 'offline')
  assert.equal((await searchRemote('test', fail(503))).error, 'server')
  const partial = await searchRemote('test', async q => {
    if (q !== 'test') throw { status: 502 }
    return { users: [{ id: 2 }] }
  })
  assert.equal(partial.error, 'partial')
  assert.deepEqual(partial.users, [{ id: 2 }])
  assert.equal((await searchRemote('test', async () => ({ users: [] }))).error, null)
})

test('closed hub wakes only at expiry and opening schedules minute boundaries', async () => {
  const t = clock(), seen = []
  const start = open => focusTimer(125000, open, v => seen.push(v), t.now, t.schedule, t.cancel)
  const stop = start(false)
  assert.deepEqual([...t.pending.values()], [125000])
  stop()
  start(true)
  assert.deepEqual([...t.pending.values()], [5000])
  await t.advance(5000)
  await t.advance(130000) // browser throttled this timer in a background tab
  assert.deepEqual(seen, [3, 3, 2, 0])
  assert.equal(t.pending.size, 0)
})
