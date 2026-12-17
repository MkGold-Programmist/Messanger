import test from 'node:test'
import assert from 'node:assert/strict'
import {imageDimensions,smaller} from '../src/lib/mediaBudget.js'
test('image resize preserves aspect ratio and never enlarges',()=>{assert.deepEqual(imageDimensions(4000,3000),[1600,1200]);assert.deepEqual(imageDimensions(320,240),[320,240])})
test('compression only replaces original when worthwhile',()=>{const a={size:1000},b={size:700};assert.equal(smaller(a,b),b);assert.equal(smaller(a,{size:970}),a);assert.equal(smaller(a,null),a)})
