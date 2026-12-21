import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTimeline, recentMessages, nextExpiry, trimChats, observeBlock } from '../src/lib/timeline.js'

const rows = Array.from({ length: 10000 }, (_, i) => ({ id: i + 1, created_at: i < 5000 ? 'a' : 'b' }))
const group = list => buildTimeline(list, String, String)

test('10,000 messages retain ordering and day boundaries with stable block keys', () => {
  const days = group(rows)
  assert.deepEqual(days.map(d => d.label), ['a', 'b'])
  const blocks = days.flatMap(d => d.blocks)
  assert.ok(blocks.every(b => b.items.length <= 16))
  assert.deepEqual(blocks.flatMap(b => b.items.map(x => x.m)), rows)
  const tail = group(rows.slice(-94))[0].blocks
  assert.deepEqual(tail.map(b => b.key), blocks.slice(-tail.length).map(b => b.key))
  assert.ok(blocks.filter(b => b.items.at(-1).i >= rows.length - 32).length <= 3)
})

test('pending messages remain visible but stay out of the history cache', () => {
  const list = [...rows.slice(-4), { id: 'tmp-1', created_at: 'b' }]
  assert.equal(group(list)[0].blocks.at(-1).bucket, 'pending')
  assert.deepEqual(recentMessages(list, 3), rows.slice(-3))
})

test('chat cache evicts oldest entries by total message count and chat count', () => {
  const cache = new Map(rows.slice(0, 12).map(m => [m.id, { messages: rows.slice(0, 150) }]))
  trimChats(cache, 18, 450)
  assert.deepEqual([...cache.keys()], [10, 11, 12])
  trimChats(cache, 2, 450)
  assert.deepEqual([...cache.keys()], [11, 12])
})

test('expiry timer skips expired messages and stops when done', () => {
  const items = [100, 10, 50].map(ms => ({ expires_at: new Date(ms).toISOString() }))
  assert.equal(nextExpiry(items, 20), 50)
  assert.equal(nextExpiry(items, 100), Infinity)
})

test('blocks share observers, compensate for height changes above viewport and release them', t => {
  const observers = []
  class Observer {
    constructor(callback) { this.callback = callback; observers.push(this) }
    observe() {}
    unobserve() {}
    disconnect() { this.closed = true }
  }
  for (const name of ['IntersectionObserver', 'ResizeObserver']) {
    const old = globalThis[name]
    globalThis[name] = Observer
    t.after(() => { if (old) globalThis[name] = old; else delete globalThis[name] })
  }
  const root = { scrollTop: 500, getBoundingClientRect: () => ({ top: 0 }) }
  const a = { getBoundingClientRect: () => ({ height: 100, bottom: -40 }) }
  const b = { getBoundingClientRect: () => ({ height: 100, bottom: 200 }) }
  const states = []
  const stopA = observeBlock(root, a, visible => states.push(visible))
  const stopB = observeBlock(root, b, assert.fail)
  assert.equal(observers.length, 2)
  observers[0].callback([{ target: a, isIntersecting: false }, { target: a, isIntersecting: true }])
  assert.deepEqual(states, [false, true])
  observers[1].callback([a, b].map(target => ({ target, contentRect: { height: 125 } })))
  assert.equal(root.scrollTop, 525)
  stopA()
  assert.ok(!observers[0].closed)
  stopB()
  assert.ok(observers.every(observer => observer.closed))
})
