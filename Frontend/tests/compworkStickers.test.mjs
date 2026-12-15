import test from 'node:test'
import assert from 'node:assert/strict'
import { COMPWORK_PACKS, COMPWORK_STICKERS, compworkSticker, matchesSticker } from '../src/lib/compworkStickers.js'

test('56 unique stickers in four official packs use the supported message namespace',()=>{
  assert.equal(COMPWORK_PACKS.length,4)
  assert.equal(COMPWORK_STICKERS.length,56)
  assert.equal(new Set(COMPWORK_STICKERS.map(s=>s.ref)).size,56)
  for(const s of COMPWORK_STICKERS){
    assert.match(s.ref,/^bastion\/[a-z0-9_-]{1,40}$/)
    assert.equal(compworkSticker[s.name],s)
    assert.ok(s.label && s.emoji && s.eyes && s.pose)
  }
})
test('search handles Russian case, multiple words and emoji',()=>{
  const s=compworkSticker['cw-work-focus']
  assert.ok(matchesSticker(s,'В РАБОТЕ'))
  assert.ok(matchesSticker(s,'занят задача'))
  assert.ok(matchesSticker(s,'💻'))
  assert.ok(!matchesSticker(s,'кофе'))
  assert.ok(matchesSticker(s,'  '))
})
