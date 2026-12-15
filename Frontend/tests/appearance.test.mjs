import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ACCENTS, accentOf } from '../src/lib/accent.js'
import { styles, styleOf, themeGlyph } from '../src/lib/styles.js'
import { WALLPAPERS, findWallpaper } from '../src/lib/wallpapers.js'

const newAccents = ['midnight','jade','copper','plum','lagoon','indigo']
const newStyles = ['atelier','noir','fjord','iris']
const boot = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/appearance.css', import.meta.url), 'utf8')
const glyphs = readFileSync(new URL('../src/components/ui/chatGlyphs.jsx', import.meta.url), 'utf8')
function simulateBoot(id) {
  const attrs = {}, props = {}
  const root = { classList: { toggle() {} }, setAttribute(k,v) { attrs[k]=v }, style: {setProperty(k,v) {props[k]=v}} }
  runInNewContext(boot, {
    document: {documentElement:root}, localStorage: {getItem(k) {return k==='bastion.accent'?id:'light'}},
    matchMedia:()=>({matches:false}), window:{},
  })
  return {attrs,props}
}
function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
  return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722
}
test('all accent palettes match pre-render colors', () => {
  assert.equal(new Set(ACCENTS.map(a=>a.id)).size, ACCENTS.length)
  for (const a of ACCENTS) {
    const {attrs,props}=simulateBoot(a.id)
    if(a.id==='red') {assert.equal(attrs['data-accent'],undefined);continue}
    assert.equal(attrs['data-accent'],a.id)
    assert.equal(props['--b-light'],a.light)
    assert.equal(props['--b-dark'],a.dark)
  }
  for(const bad of ['unknown','__proto__','constructor']) assert.equal(simulateBoot(bad).attrs['data-accent'],accentOf(bad).id)
})
test('new accent swatches contrast with white at least 4.5:1',()=>{
  for(const id of newAccents) {
    const a=accentOf(id)
    assert.equal(a.id,id)
    for(const hex of [a.light,a.dark]) assert.ok(1.05/(luminance(hex)+0.05)>=4.5,id+' '+hex)
  }
})
test('new conversation styles have unique identifiers and chat glyphs',()=>{
  assert.equal(new Set(styles.map(s=>s[0])).size,styles.length)
  for(const id of newStyles) {
    assert.equal(styleOf(id)[0],id)
    assert.equal(themeGlyph(id,'chats'),'chat-'+id)
    assert.ok(glyphs.includes("'chat-"+id+"'"))
  }
  assert.equal(styleOf('unknown')[0],'studio')
})
test('new wallpapers are registered and have CSS definitions',()=>{
  assert.equal(new Set(WALLPAPERS.map(w=>w.id)).size,WALLPAPERS.length)
  for(const id of ['linen','ripple','gridfine']) {
    const w=findWallpaper(id)
    assert.equal(w.id,id)
    assert.ok(css.includes('.'+w.css+' '))
  }
  assert.equal(findWallpaper('blueprint').id,'hatch')
})
