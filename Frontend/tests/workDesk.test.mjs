import test from 'node:test'
import assert from 'node:assert/strict'
import {priorityItems,groupSpaces,matchesText} from '../src/lib/workDesk.js'
test('priority queue deduplicates and sorts overdue work first',()=>{const t={id:1,title:'Task',overdue:true};const rows=priorityItems({commitments:{mine:[{id:2,text:'Promise',chat_id:'c',message_id:3}]},tasks:{hot:[t],new:[t],review:[]},deals:[]});assert.equal(rows.length,2);assert.equal(rows[0].href,'/tasks/1')})
test('team spaces exclude archived and personal conversations',()=>{assert.deepEqual(groupSpaces([{id:1,type:'direct'},{id:2,type:'group',is_archived:true},{id:3,type:'group'},{id:4,type:'channel',is_pinned:true}]).map(x=>x.id),[4,3])})
test('search matches multiple words across fields',()=>{assert.ok(matchesText('ОТЧЁТ задача','Отчёт за неделю','Задача'));assert.ok(!matchesText('другое','Отчёт'))})
