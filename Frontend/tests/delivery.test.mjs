import test from 'node:test'
import assert from 'node:assert/strict'
import { createDelivery } from '../src/lib/delivery.js'

const items = ['a', 'a', 'b'].map((chatId, key) => ({ chatId, key }))
const active = () => true

test('slow mode pauses only its chat and preserves order across repeated network events', async () => {
  let time = 0
  const queue = createDelivery(() => time)
  const calls = []
  const done = []
  const send = async item => {
    calls.push(item.key)
    if (calls.length === 1) throw Object.assign(new Error(), { status: 429, retryAfter: '9', chatLimited: true })
    return item
  }
  const run = () => queue.drain(items.filter(i => !done.includes(i.key)), active, send, i => done.push(i.key))
  await run()
  time = 8999
  await run()
  assert.deepEqual(calls, [0, 2])
  assert.equal(queue.nextDelay(items.slice(0, 2)), 1)
  time++
  await run()
  assert.deepEqual(done, [2, 0, 1])
})

test('temporary failures keep the same item and suppress early retries', async () => {
  for (const status of [0, 401, 408, 429, 503]) {
    let time = 0
    const queue = createDelivery(() => time)
    let calls = 0
    const send = async item => {
      calls++
      assert.equal(item, items[0])
      throw Object.assign(new Error(), { status })
    }
    const run = () => queue.drain(items, active, send, assert.fail)
    await run()
    const delay = queue.nextDelay(items)
    assert.ok(delay >= 2000)
    time = delay - 1
    await run()
    assert.equal(calls, 1)
    time++
    await run()
    assert.equal(calls, 2)
    assert.ok(queue.nextDelay(items) >= delay)
  }
})

test('late response cannot complete messages for a different account', async () => {
  let current = true
  let calls = 0
  await createDelivery().drain(items, () => current, async () => {
    calls++
    current = false
  }, assert.fail)
  assert.equal(calls, 1)
})

test('validation errors do not block the next message', async () => {
  const results = []
  await createDelivery().drain(items, active, async item => {
    if (!item.key) throw Object.assign(new Error(), { status: 422 })
    return item
  }, (item, saved, error) => results.push(error?.status || saved.key))
  assert.deepEqual(results, [422, 1, 2])
})
