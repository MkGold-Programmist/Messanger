import test from 'node:test'
import assert from 'node:assert/strict'
import { WORK_TEMPLATES, appendTemplate } from '../src/lib/workTemplates.js'
import { appearanceMotion } from '../src/lib/appearanceMotion.js'
import { ACCENTS } from '../src/lib/accent.js'

test('work templates preserve existing drafts and are unique',()=>{
  assert.equal(WORK_TEMPLATES.length,4)
  assert.equal(new Set(WORK_TEMPLATES.map(t=>t.id)).size,4)
  for(const t of WORK_TEMPLATES){
    assert.ok(t.text.includes('**'))
    assert.equal(appendTemplate('',t.text),t.text)
    assert.equal(appendTemplate('Existing draft',t.text),'Existing draft\n\n'+t.text)
  }
})
test('all palettes have a supported finite transition',()=>{
  const valid=['radial','soft','sweep','prism']
  for(const a of ACCENTS)assert.ok(valid.includes(appearanceMotion(a.id)))
  assert.equal(appearanceMotion('__proto__'),'radial')
  assert.equal(new Set(ACCENTS.map(a=>appearanceMotion(a.id))).size,4)
})
