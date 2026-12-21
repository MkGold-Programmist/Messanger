import test from 'node:test'
import assert from 'node:assert/strict'
import { motionLevel, replyOffset, REPLY_THRESHOLD } from '../src/lib/motion.js'

test('reply threshold, resistance, return and vertical scroll', () => {
  assert.equal(replyOffset(-54, 0), -54)
  assert.equal(replyOffset(-55, 0), -REPLY_THRESHOLD)
  assert.ok(replyOffset(-200, 5) < -55 && replyOffset(-200, 5) >= -75)
  for (const [x, y] of [[-7, 0], [70, 1], [-80, -31], [-20, 19], [0, 0]]) {
    assert.equal(replyOffset(x, y), 0)
  }
})

test('resource saving and OS preference override animation intensity', t => {
  const old = globalThis.window
  let reduce = false
  globalThis.window = { matchMedia: () => ({ matches: reduce }) }
  t.after(() => { if (old) globalThis.window = old; else delete globalThis.window })
  const root = { dataset: { cwMotion: 'full' } }
  assert.equal(motionLevel(root), 'full')
  root.dataset.cwMotion = 'subtle'
  assert.equal(motionLevel(root), 'subtle')
  root.dataset.cwPerformance = 'true'
  assert.equal(motionLevel(root), 'off')
  root.dataset.cwPerformance = 'false'
  root.dataset.cwMotion = 'off'
  assert.equal(motionLevel(root), 'off')
  root.dataset.cwMotion = 'full'
  reduce = true
  assert.equal(motionLevel(root), 'off')
})
