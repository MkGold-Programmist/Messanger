import test from 'node:test'
import assert from 'node:assert/strict'
import { chatPages } from '../src/lib/chatPages.js'

const first = { server_time: 'start', next_after_id: 300 }
test('601 changes retain the original watermark until the last page', async () => {
  const times = []
  const next = async ({ since, after_id }) => {
    assert.equal(since, 'old')
    return { server_time: 'later', next_after_id: after_id === 300 ? 600 : null }
  }
  for await (const page of chatPages(first, 'old', next, {})) times.push(page.server_time)
  assert.deepEqual(times, ['old', 'old', 'start'])
})

test('switching chats stops pagination', async () => {
  const signal = { aborted: false }
  for await (const page of chatPages(first, 'old', assert.fail, signal)) {
    assert.equal(page.server_time, 'old')
    signal.aborted = true
  }
})

test('a repeated cursor cannot loop', async () => {
  const pages = chatPages(first, 'old', async () => first, {})
  await pages.next()
  await assert.rejects(pages.next(), /cursor/)
})
