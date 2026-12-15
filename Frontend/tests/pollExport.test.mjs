import test from 'node:test'
import assert from 'node:assert/strict'
import {pollCsv} from '../src/lib/pollExport.js'
test('aggregate CSV does not export voter identities and escapes formulas',()=>{const csv=pollCsv('=1+1',{total_voters:2,options:[{text:'A; "B"',count:1,voters:[{display_name:'private'}]}]});assert.ok(csv.includes("'=1+1"));assert.ok(csv.includes('A; ""B""'));assert.ok(!csv.includes('private'));assert.ok(csv.includes('"50"'))})
