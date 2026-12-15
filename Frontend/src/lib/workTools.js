export function projectSummary(rows){const total=rows.length,done=rows.filter(t=>t.status==='done').length;return {total,done,overdue:rows.filter(t=>t.overdue).length,percent:total?Math.round(done/total*100):0}}
export function weeklySummary(rows,start,end){
 const date=s=>s?new Date(s).toLocaleDateString('sv-SE'):''
 const completed=rows.filter(t=>t.status==='done'&&date(t.closed_at)>=start&&date(t.closed_at)<=end)
 const open=rows.filter(t=>!['done','deferred'].includes(t.status))
 return ['Рабочий отчёт · '+start+' — '+end,'','Выполнено ('+completed.length+'):',...completed.map(t=>'• '+t.title),'','Открыто ('+open.length+'):',...open.map(t=>'• '+t.title+(t.overdue?' [просрочено]':'')),'','Следующие шаги:'].join('\n')
}
