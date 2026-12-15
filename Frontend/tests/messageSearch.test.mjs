import test from 'node:test'
import assert from 'node:assert/strict'
import { localDayRange, toggleReaction } from '../src/lib/messageSearch.js'

test('Поиск по дате начинается и заканчивается местной полуночью', () => {
  const previous = process.env.TZ
  try {
    process.env.TZ = 'Asia/Qyzylorda'
    assert.deepEqual(localDayRange('2026-12-14'), { start: '2026-12-13T19:00:00.000Z', end: '2026-12-14T19:00:00.000Z' })
    process.env.TZ = 'Europe/Berlin'
    const { start, end } = localDayRange('2026-03-29')
    assert.equal(Date.parse(end) - Date.parse(start), 23 * 3600000)
    assert.deepEqual(localDayRange(''), {})
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('Счётчик и список участников реакции обновляются вместе', () => {
  const first = toggleReaction([], '👍', 'ann')
  const other = [{ ...first[0], mine: false }]
  const two = toggleReaction(other, '👍', 'bob')
  assert.deepEqual(two[0], { count: 2, user_ids: ['ann', 'bob'], mine: true, emoji: '👍' })
  assert.deepEqual(toggleReaction(two, '👍', 'bob'), other)
  assert.deepEqual(toggleReaction(first, '👍', 'ann'), [])
  assert.deepEqual(other[0].user_ids, ['ann'])
})

test('A new reaction replaces the previous one without removing other users',()=>{const rows=[{emoji:'👍',count:2,mine:true,user_ids:['ann','bob']},{emoji:'❤️',count:1,mine:false,user_ids:['ann']}];const next=toggleReaction(rows,'❤️','bob');assert.deepEqual(next.map(r=>[r.emoji,r.count,r.mine]),[['👍',1,false],['❤️',2,true]]);assert.equal(toggleReaction(next,'❤️','bob').filter(r=>r.mine).length,0)})
