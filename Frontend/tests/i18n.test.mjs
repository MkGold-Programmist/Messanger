import test from 'node:test'
import assert from 'node:assert/strict'
import en from '../src/locales/en.js'
import tg from '../src/locales/tg.js'
import { resolveLocale, setLocale, getLocale, subscribeLocale, tr } from '../src/lib/i18n.js'
import { dayLabel, lastSeen, membersLabel } from '../src/lib/format.js'

test('saved preference wins, then the first supported browser language, then Russian', () => {
  assert.equal(resolveLocale('tg', ['en-US']), 'tg')
  assert.equal(resolveLocale('obsolete', ['fr', 'tg-Cyrl-TJ', 'en']), 'tg')
  assert.equal(resolveLocale(null, ['EN-GB']), 'en')
  assert.equal(resolveLocale(null, ['it']), 'ru')
})

test('catalogs cover the same keys and preserve every interpolation token', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(tg).sort())
  const tokens = text => (text.match(/\{\w+\}/g) || []).sort()
  for (const key of Object.keys(en)) {
    for (const catalog of [en, tg]) {
      assert.ok(catalog[key].trim(), key)
      assert.deepEqual(tokens(catalog[key]), tokens(key), key)
    }
  }
})

test('language changes notify subscribers and preserve literal interpolation values', async () => {
  const seen = []
  const unsubscribe = subscribeLocale(() => seen.push(getLocale()))
  try {
    await setLocale('en')
    assert.equal(tr('Вход'), 'Sign in')
    assert.equal(tr('Здравствуйте, {name}', { name: '$& {name}' }), 'Hello, $& {name}')
    assert.equal(membersLabel(21), '21 members')
    await setLocale('tg')
    assert.equal(dayLabel(new Date()), 'Имрӯз')
    assert.equal(lastSeen({ online: true }), 'онлайн')
    assert.equal(membersLabel(3), '3 иштирокчӣ')
    await setLocale('invalid')
    assert.deepEqual(seen, ['en', 'tg'])
    const pending = setLocale('en')
    await setLocale('ru')
    await pending
    assert.equal(getLocale(), 'ru')
    assert.equal(membersLabel(21), '21 участник')
  } finally {
    unsubscribe()
    await setLocale('ru')
  }
})
