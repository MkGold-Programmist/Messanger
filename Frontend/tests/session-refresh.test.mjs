import test from 'node:test'
import assert from 'node:assert/strict'
import { api, tokenStore } from '../src/lib/api.js'

test('refresh after 401 only signs out on confirmed expiry', async (t) => {
  const original = globalThis.fetch
  const events = []
  globalThis.window = { dispatchEvent: e => events.push(e.type) }
  t.after(() => {
    globalThis.fetch = original
    delete globalThis.window
    tokenStore.set(null)
  })
  for (const status of [503, 429, 0, 401, 200]) {
    events.length = 0
    tokenStore.set('old')
    let calls = 0
    globalThis.fetch = async (url, options) => {
      calls++
      if (calls === 1) return new Response(null, { status: 401 })
      if (calls === 2) {
        assert.equal(url, '/api/auth/refresh')
        if (!status) throw new TypeError('offline')
        return Response.json({ access_token: 'new', user: { id: 1 } }, { status })
      }
      assert.equal(options.headers.Authorization, 'Bearer new')
      return Response.json({ ok: true })
    }
    if (status === 200) assert.deepEqual(await api.get('/api/example'), { ok: true })
    else await assert.rejects(api.get('/api/example'), { status })
    assert.equal(calls, status === 200 ? 3 : 2)
    assert.equal(events.includes('bastion:logout'), status === 401)
    assert.equal(tokenStore.get(), status === 401 ? null : status === 200 ? 'new' : 'old')
  }
})
