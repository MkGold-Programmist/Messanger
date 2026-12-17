import test from 'node:test'
import assert from 'node:assert/strict'
import {projectSummary,weeklySummary} from '../src/lib/workTools.js'
test('project progress uses real completed tasks',()=>{assert.deepEqual(projectSummary([{status:'done'},{status:'new',overdue:true}]),{total:2,done:1,overdue:1,percent:50});assert.equal(projectSummary([]).percent,0)})
test('weekly report includes completed tasks in the chosen period only',()=>{const report=weeklySummary([{title:'Included',status:'done',closed_at:'2026-12-10T12:00:00Z'},{title:'Excluded',status:'done',closed_at:'2026-11-10T12:00:00Z'},{title:'Open',status:'new',overdue:true}],'2026-12-09','2026-12-15');assert.ok(report.includes('Included'));assert.ok(!report.includes('Excluded'));assert.ok(report.includes('Open [просрочено]'))})
