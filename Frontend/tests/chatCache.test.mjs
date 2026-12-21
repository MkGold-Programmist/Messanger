import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('session reset discards in-flight chat prefetch and allows fresh requests', async () => {
  const requests = []
  globalThis.__cacheTestApi = { get: () => new Promise(resolve => requests.push(resolve)) }
  const source = (await readFile(new URL('../src/lib/chatCache.js', import.meta.url), 'utf8'))
    .replace("'./timeline.js'", JSON.stringify(new URL('../src/lib/timeline.js', import.meta.url).href))
    .replace("import { studioSnapshot } from './studio'", 'const studioSnapshot = () => ({ performance: false })')
    .replace("import { api } from './api'", 'const api = globalThis.__cacheTestApi')
  const cache = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
  try {
    const stale = cache.prefetchChat('shared-chat')
    cache.clearChatCache()
    const current = cache.prefetchChat('shared-chat')
    assert.equal(requests.length, 4)
    requests[0]({ messages: [{ text: 'old account' }], has_more: false })
    requests[1]({ members: [] })
    await stale
    assert.equal(cache.getCachedChat('shared-chat'), undefined)
    requests[2]({ messages: [{ text: 'new account' }], has_more: false })
    requests[3]({ members: [] })
    await current
    assert.equal(cache.getCachedChat('shared-chat').messages[0].text, 'new account')
    cache.clearChatCache()
    assert.equal(cache.getCachedChat('shared-chat'), undefined)
  } finally { delete globalThis.__cacheTestApi }
})
